import {createHash} from "node:crypto";
import {getStore} from "@netlify/blobs";
import webpush from "web-push";
import {boardOrigin,database,members,reply} from "../lib/planning.mjs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key = endpoint => createHash("sha256").update(endpoint).digest("hex");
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

async function postMessage(data,context) {
  const content = typeof data.message === "string" ? data.message.trim() : "";
  if (!members.has(data.user) || !content || content.length > 280 ||
      typeof data.requestId !== "string" || !uuid.test(data.requestId)) return reply({error:"invalid_message"},400);
  const sql = database();
  const findExisting = async () => {
    const [row] = await sql`select id::float8 as id,user_name,message,created_at,request_id
      from monet_messages where request_id = ${data.requestId}`;
    return row?.user_name === data.user && row.message === content ? row : null;
  };
  let row;
  try {
    [row] = await sql`insert into monet_messages(request_id,user_name,message)
      values (${data.requestId},${data.user},${content})
      on conflict (request_id) do nothing
      returning id::float8 as id,user_name,message,created_at,request_id`;
    if (!row) {
      const existing = await findExisting();
      return existing ? reply({message:existing}) : reply({error:"message_conflict"},409);
    }
  } catch (error) {
    if (error.message === "chat_rate_limited") {
      const existing = await findExisting();
      return existing ? reply({message:existing}) : reply({error:"rate_limited"},429);
    }
    return reply({error:"message_unavailable"},502);
  }
  const notification = readVapid().then(vapid=>sendPush(vapid,row,data.endpoint)).catch(()=>{});
  if (context?.waitUntil) context.waitUntil(notification);
  else await notification;
  return reply({message:row},201);
}

export default async function handler(request,context) {
  if (new URL(request.url).origin !== boardOrigin) {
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
    if (data?.action === "message") return await postMessage(data,context);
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
