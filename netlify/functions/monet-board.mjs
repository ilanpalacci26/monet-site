import {boardOrigin,database,members,reply} from "../lib/planning.mjs";

const durations = [1,2,3,4,6,8,12,24];
const resources = ["use_monet1","use_monet2"];
const choices = [...resources,"need_one","need_both"];
const validId = value => Number.isSafeInteger(value) && value > 0;
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));

async function readBoard(sql,url) {
  const before = Number(url.searchParams.get("before"));
  if (validId(before)) {
    const rows = await sql`select id::float8 as id,user_name,message,created_at,request_id from monet_messages
      where id < ${before} order by id desc limit 30`;
    return reply({messages:rows});
  }
  const user = url.searchParams.get("user");
  const member = members.has(user) ? user : null;
  const offset = Math.min(100000,Math.max(0,Number.parseInt(url.searchParams.get("history"),10) || 0));
  const next = Number(url.searchParams.get("after"));
  const after = validId(next) ? next : null;
  const [row] = await sql`
    with heartbeat as (
      insert into monet_presence(user_name) select ${member}::text where ${member}::text is not null
      on conflict (user_name) do update set seen_at=now()
      where monet_presence.seen_at < now()-interval '30 seconds'
    )
    select
      coalesce((select jsonb_agg(e) from monet_entries e),'[]') as entries,
      coalesce((select jsonb_agg(l) from monet_last_used l),'[]') as last_used,
      coalesce((select jsonb_agg(b order by b.starts_at) from monet_bookings b
        where b.ends_at>now()),'[]') as bookings,
      coalesce((select jsonb_agg(q order by q.joined_at,q.id) from monet_queue q),'[]') as waiting,
      coalesce((select jsonb_agg(h order by h.started_at desc,h.id desc)
        from (select * from monet_usage_history order by started_at desc,id desc limit 21 offset ${offset}) h),'[]') as history,
      coalesce((select jsonb_agg(l) from monet_last_booking_use l),'[]') as last_booked,
      coalesce((select jsonb_agg(m order by m.id desc) from (
        select id,user_name,message,created_at,request_id from monet_messages
        where ${after}::bigint is null or id>${after}::bigint
        order by (case when ${after}::bigint is not null then id end) asc,id desc limit 30
      ) m),'[]') as messages,
      coalesce((select jsonb_agg(user_name order by user_name) from (
        select user_name from monet_presence where seen_at>now()-interval '100 seconds'
        union select ${member}::text where ${member}::text is not null
      ) p),'[]') as online
  `;
  return reply(row);
}

async function updateEntry(sql,data) {
  const {mode,user,choice,comment,hours,id,updatedAt} = data;
  if (!choices.includes(choice) || comment !== null && (typeof comment !== "string" || comment.length > 500) ||
      !["start","resize","comment","release"].includes(mode) ||
      (["start","resize"].includes(mode) && !durations.includes(hours))) return null;
  if (mode === "start" && id == null) {
    return sql`insert into monet_entries(user_name,choice,hours,comment)
      values (${user},${choice},${hours},${comment}) returning id,to_jsonb(monet_entries) as row`;
  }
  if (!validId(id) || !validDate(updatedAt)) return null;
  if (mode === "release") {
    return sql`delete from monet_entries where id=${id} and user_name=${user} and choice=${choice}
      and updated_at=${updatedAt} and (expires_at is null or expires_at>now()) returning id`;
  }
  if (mode === "comment") {
    return sql`update monet_entries set comment=${comment}
      where id=${id} and user_name=${user} and choice=${choice}
      and updated_at=${updatedAt} and (expires_at is null or expires_at>now()) returning id,to_jsonb(monet_entries) as row`;
  }
  return sql`update monet_entries set hours=${hours},comment=${comment}
    where id=${id} and user_name=${user} and choice=${choice} and updated_at=${updatedAt}
    and (${mode}='start' and expires_at<=now()
      or ${mode}='resize' and (expires_at is null or expires_at>now())) returning id,to_jsonb(monet_entries) as row`;
}

async function updateBoard(sql,data) {
  if (!data || !members.has(data.user)) return null;
  if (data.action === "entry") return updateEntry(sql,data);
  const {user,choice,id} = data;
  if (data.action === "book" && resources.includes(choice) && durations.includes(data.hours) && validDate(data.start)) {
    return sql`insert into monet_bookings(user_name,choice,starts_at,hours)
      values (${user},${choice},${data.start},${data.hours}) returning id,to_jsonb(monet_bookings) as row`;
  }
  if (data.action === "cancel_booking" && validId(id)) {
    return sql`delete from monet_bookings where id=${id} and user_name=${user} returning id`;
  }
  if (data.action === "join" && resources.includes(choice)) {
    return sql`insert into monet_queue(user_name,choice) values (${user},${choice}) returning id,to_jsonb(monet_queue) as row`;
  }
  if (data.action === "leave" && validId(id)) {
    return sql`delete from monet_queue where id=${id} and user_name=${user} returning id`;
  }
  return null;
}

export default async function handler(request) {
  const url = new URL(request.url);
  if (url.origin !== boardOrigin) return reply({error:"unavailable"},404);
  try {
    const sql = database();
    if (request.method === "GET") return await readBoard(sql,url);
    if (request.method !== "POST") return reply({error:"method_not_allowed"},405);
    if (request.headers.get("origin") !== boardOrigin ||
        !request.headers.get("content-type")?.startsWith("application/json")) return reply({error:"invalid_request"},403);
    const body = await request.text();
    if (body.length > 4096) return reply({error:"invalid_request"},413);
    const rows = await updateBoard(sql,JSON.parse(body));
    if (!rows) return reply({error:"invalid_request"},400);
    return reply({data:rows});
  } catch (error) {
    const known = ["slot_taken","future_only","monet_already_in_use","monet_duration_already_elapsed"];
    if (known.includes(error.message)) return reply({error:error.message},409);
    if (error.code === "23505") return reply({error:"status_changed"},409);
    if (error instanceof SyntaxError) return reply({error:"invalid_request"},400);
    console.error("Planning API unavailable",error.code || error.name);
    return reply({error:"unavailable"},503);
  }
}
