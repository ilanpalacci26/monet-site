let bookings = [], waiting = [], historyRows = [];
let historyOffset = 0;
const $ = selector => document.querySelector(selector);
const login = $("#login");
const week = new Date();
week.setHours(0,0,0,0);
week.setDate(week.getDate() - (week.getDay() + 6) % 7);
const resources = CHOICES.filter(c => c.monetKey);
const label = key => resources.find(r => r.key === key).monetLabel;
const stamp = date => new Date(date).toLocaleString("en-GB", {
  day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"
});

function button(text, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.onclick = fn;
  return b;
}

function line(parent, text, action) {
  const row = document.createElement("div");
  row.className = "record";
  const span = document.createElement("span");
  span.textContent = text;
  row.append(span);
  if (action) row.append(action);
  parent.append(row);
  return row;
}

function occupant(key) {
  const row = activeEntriesFor(key)[0];
  if (row) return row;
  const slot = bookings.find(b => b.choice === key && Date.parse(b.starts_at) <= Date.now()
    && Date.parse(b.ends_at) > Date.now());
  return slot && {...slot,expires_at:slot.ends_at};
}

async function write(request) {
  const {error, data} = await request.select("id");
  if (error || !data?.length) {
    const reason = error?.message || "";
    showToast(reason.includes("slot_taken") ? "That time overlaps a session or reservation." :
      reason.includes("future_only") ? "Choose a future time." : "Could not save. Check and retry.");
  }
  await loadEntries();
  return !error && data?.length;
}

const book = $("#book");
for (const h of HOUR_OPTIONS) book.elements.hours.add(new Option(h + "h", h, false, h === DEFAULT_HOURS));
book.onsubmit = async e => {
  e.preventDefault();
  const date = new Date(book.elements.starts.value);
  if (!(date > new Date())) return showToast("Choose a future time.");
  book.querySelector("button").disabled = true;
  try {
    const ok = await write(db.from("monet_bookings").insert({
      choice:book.elements.choice.value, starts_at:date.toISOString(), hours:Number(book.elements.hours.value)
    }));
    if (ok) {
      week.setTime(date.getTime());
      shiftWeek(-((date.getDay()+6)%7));
      showToast("Reservation saved.");
    }
  } finally { book.querySelector("button").disabled = false; }
};

function shiftWeek(days) {
  week.setDate(week.getDate()+days);
  week.setHours(0,0,0,0);
  renderCalendar();
}
$("#prev").onclick = () => shiftWeek(-7);
$("#next").onclick = () => shiftWeek(7);

function renderCalendar() {
  const grid = $("#calendar");
  grid.replaceChildren();
  $("#week-label").textContent = "Week of " + week.toLocaleDateString("en-GB", {day:"numeric",month:"long",year:"numeric"});
  const day = new Date(week);
  for (let i=0;i<7;i++) {
    const next = new Date(day);
    next.setDate(day.getDate()+1);
    const row = line(grid, day.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"}));
    const slots = bookings.filter(b => Date.parse(b.starts_at)<next && Date.parse(b.ends_at)>day && Date.parse(b.ends_at)>Date.now());
    const group = document.createElement("div");
    if (!slots.length) group.textContent = "—";
    for (const b of slots) {
      const cancel = b.user_name === currentUser ? button("Cancel", () =>
        write(db.from("monet_bookings").delete().eq("id",b.id))) : null;
      line(group, label(b.choice)+" · "+capitalize(b.user_name)+" · "+stamp(b.starts_at)+" → "+stamp(b.ends_at),cancel);
    }
    row.append(group);
    day.setTime(next.getTime());
  }
}

const notified = new Set();
const reminders = new Map();
function renderQueue() {
  const grid = $("#queues");
  grid.replaceChildren();
  for (const resource of resources) {
    const key = resource.key;
    const rows = waiting.filter(r => r.choice === key);
    const mine = rows.find(r => r.user_name === currentUser);
    const holder = occupant(key);
    const names = rows.map((r,i) => (i+1)+". "+capitalize(r.user_name)).join(" · ");
    const toggle = button(mine ? "Leave" : "Join", () => write(mine ?
      db.from("monet_queue").delete().eq("id",mine.id) :
      db.from("monet_queue").insert({choice:key})));
    toggle.disabled = !mine && (!holder || holder.user_name === currentUser);
    line(grid,resource.monetLabel+" · "+(names || "Nobody waiting"),toggle);
    if (holder || !mine) notified.delete(key);
    else if (!notified.has(key)) {
      notified.add(key);
      popup("Waiting list",resource.monetLabel+" is free. Your position is "+(rows.indexOf(mine)+1)+".");
    }
    const entry = findEntry(currentUser,key);
    const end = Date.parse(entry?.expires_at);
    const old = reminders.get(key);
    if (old && (old.end !== end || end <= Date.now())) {
      old.item.remove();
      reminders.delete(key);
      updateTitle();
    }
    if (end > Date.now() && end-Date.now() <= 900000 && !reminders.has(key)) {
      const longer = HOUR_OPTIONS.find(h => h > entry.hours);
      const extend = longer && button("Extend to "+longer+"h total",() => {
        const live = findEntry(currentUser,key);
        if (!isActive(live) || Date.parse(live.expires_at)!==end) return;
        save(resource,"resize",longer,live.comment || "");
      });
      const item = popup(resource.monetLabel,"Your session ends at "+stamp(end)+
        (longer ? "." : ". Maximum duration reached."),extend);
      reminders.set(key,{end,item});
    }
  }
}

$("#older").onclick = () => { historyOffset += 20; loadEntries(); };
$("#newer").onclick = () => { historyOffset = Math.max(0, historyOffset-20); loadEntries(); };
function renderHistory() {
  const panel = $("#history");
  panel.replaceChildren();
  for (const r of historyRows.slice(0,20)) {
    const end = Date.parse(r.released_at || r.planned_end);
    const active = end > Date.now();
    const mins = Math.floor((Math.min(Date.now(),end)-Date.parse(r.started_at))/60000);
    const status = active ? "In use" : r.released_at && end < Date.parse(r.planned_end) ? "Released" : "Expired";
    const row = line(panel,label(r.choice)+" · "+capitalize(r.user_name)+" · "+stamp(r.started_at)+" → "+
      (active ? "now" : stamp(end))+" · "+Math.floor(mins/60)+"h "+mins%60+"m · "+status);
    row.title = "Planned end: "+stamp(r.planned_end);
  }
  if (!historyRows.length) panel.textContent = "No sessions yet.";
  $("#older").hidden = historyRows.length <= 20;
  $("#newer").hidden = historyOffset === 0;
}

function renderTeam() {
  renderQueue();
  renderCalendar();
  renderHistory();
}

function showLogin(text) {
  login.hidden = false;
  login.querySelector("p").textContent = text;
}
async function boot() {
  const {data:{session}} = await db.auth.getSession();
  if (!session) return showLogin("Use your Monet team account.");
  const {data:user,error} = await db.rpc("monet_me");
  if (error || !USERS.includes(user)) {
    return showLogin(error ? "Team access unavailable. Check the database setup." : "No Monet access for this account.");
  }
  currentUser = user;
  db.auth.onAuthStateChange((event,next) => {
    if (event === "SIGNED_OUT" || next?.user.id !== session.user.id) location.reload();
  });
  await db.realtime.setAuth();
  $("#identity").textContent = capitalize(user);
  $("main").hidden = false;
  startBoard();
  startChannels();
}
login.onsubmit = async event => {
  event.preventDefault();
  const {error} = await db.auth.signInWithPassword({
    email:login.elements.email.value.trim(), password:login.elements.password.value
  });
  login.elements.password.value = "";
  if (error) return showLogin("Sign-in failed. Check your email and password.");
  location.reload();
};
$("#logout").onclick = async () => {
  await db.auth.signOut({scope:"local"});
  location.reload();
};
boot().catch(() => showLogin("Connection failed. Please retry."));
