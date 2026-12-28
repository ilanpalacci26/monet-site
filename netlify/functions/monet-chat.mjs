import {createHash} from "node:crypto";
import {getStore} from "@netlify/blobs";
import webpush from "web-push";
import supabase from "../../config.js";

const members = new Set(["ilanh","ilanp","moshe"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key = endpoint => createHash("sha256").update(endpoint).digest("hex");
const reply = (data,status=200) => Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const subscriptions = () => getStore({name:"monet-push-v1",consistency:"strong"});

function acceptedEndpoint(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    const host = url.hostname;
    const allowed = host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com" ||
      host === "web.push.apple.com" || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
    return allowed && url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

async function readVapid() {
  const store = getStore({name:"monet-push-config",consistency:"strong"});
  const existing = await store.get("vapid",{type:"json"});
  if (existing) return existing;
  const generated = webpush.generateVAPIDKeys();
  const {modified} = await store.setJSON("vapid",generated,{onlyIfNew:true});
  return modified ? generated : await store.get("vapid",{type:"json"});
}

async function sendPush(vapid,row,ownEndpoint) {
  if (!vapid) return;
  const store = subscriptions();
  const {blobs} = await store.list();
  const payload = JSON.stringify({id:row.id, user:row.user_name, body:row.message});
  const ownKey = acceptedEndpoint(ownEndpoint) ? key(ownEndpoint) : null;
  const recipients = blobs.filter(blob => blob.key !== ownKey).slice(0,100);
  for (let index=0; index<recipients.length; index+=20) {
    await Promise.allSettled(recipients.slice(index,index+20).map(async blob => {
      const sub = await store.get(blob.key,{type:"json"});
      if (!sub || !acceptedEndpoint(sub.endpoint)) return;
      try {
        await webpush.sendNotification(sub,payload,{
          TTL:3600, timeout:2500,
          vapidDetails:{subject:"https://genuine-sable-1d6c67.netlify.app/",...vapid}
        });
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) await store.delete(blob.key);
      }
    }));
  }
}

async function callMessages(path,options={}) {
  return fetch(supabase.SUPABASE_URL+"/rest/v1/monet_messages"+path,{
    ...options, signal:AbortSignal.timeout(7000),
    headers:{apikey:supabase.SUPABASE_ANON_KEY,...options.headers}
  });
}

async function postMessage(data,vapid) {
  const content = typeof data.message === "string" ? data.message.trim() : "";
  if (!members.has(data.user) || !content || content.length > 280 ||
      typeof data.requestId !== "string" || !uuid.test(data.requestId)) return reply({error:"invalid_message"},400);
  const result = await callMessages("",{
    method:"POST",
    headers:{"Content-Type":"application/json",Prefer:"return=representation"},
    body:JSON.stringify({request_id:data.requestId,user_name:data.user,message:content})
  });
  if (result.status === 409) {
    const existing = await callMessages("?request_id=eq."+data.requestId);
    if (existing.ok) {
      const [row] = await existing.json();
      if (row?.user_name === data.user && row.message === content) return reply({message:row});
    }
  }
  if (!result.ok) {
    const failure = await result.json().catch(()=>null);
    if (failure?.message === "chat_rate_limited") return reply({error:"rate_limited"},429);
    return reply({error:"message_unavailable"},502);
  }
  const [row] = await result.json();
  await sendPush(vapid,row,data.endpoint).catch(()=>{});
  return reply({message:row},201);
}

export default async function handler(request) {
  if (new URL(request.url).origin !== "https://genuine-sable-1d6c67.netlify.app") {
    return reply({error:"unavailable"},404);
  }
  if (request.method === "GET") {
    const vapid = await readVapid().catch(()=>null);
    return reply({publicKey:vapid?.publicKey || null},vapid ? 200 : 503);
  }
  if (request.method !== "POST") return reply({error:"method_not_allowed"},405);
  if (request.headers.get("origin") !== new URL(request.url).origin ||
      !request.headers.get("content-type")?.startsWith("application/json")) return reply({error:"invalid_request"},403);
  try {
    const body = await request.text();
    if (body.length > 8192) return reply({error:"invalid_request"},413);
    const data = JSON.parse(body);
    if (data?.action === "message") return await postMessage(data,await readVapid().catch(()=>null));
    if (data?.action === "unsubscribe" && acceptedEndpoint(data.endpoint)) {
      await subscriptions().delete(key(data.endpoint));
      return reply({ok:true});
    }
    if (data?.action === "subscribe") {
      if (!await readVapid()) return reply({error:"push_unavailable"},503);
      const sub = data.subscription;
      if (!acceptedEndpoint(sub?.endpoint) || typeof sub.keys?.p256dh !== "string" ||
          !/^[A-Za-z0-9_-]{87}$/.test(sub.keys.p256dh) ||
          typeof sub.keys?.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(sub.keys.auth)) {
        return reply({error:"invalid_subscription"},400);
      }
      const store = subscriptions();
      const id = key(sub.endpoint);
      const {blobs} = await store.list();
      if (blobs.length >= 100 && !blobs.some(blob => blob.key === id)) return reply({error:"subscription_limit"},503);
      await store.setJSON(id,{endpoint:sub.endpoint,keys:{p256dh:sub.keys.p256dh,auth:sub.keys.auth}});
      return reply({ok:true});
    }
    return reply({error:"invalid_request"},400);
  } catch (error) {
    return reply({error:error instanceof SyntaxError ? "invalid_request" : "unavailable"},
      error instanceof SyntaxError ? 400 : 503);
  }
}
