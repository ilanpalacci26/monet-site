let bookings = [], waiting = [], historyRows = [];
let historyOffset = 0;
const $ = selector => document.querySelector(selector);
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

function currentBooking(key) {
  const now = Date.now();
  return bookings.find(booking => booking.choice === key &&
    Date.parse(booking.starts_at) <= now && Date.parse(booking.ends_at) > now);
}

function occupant(key) {
  const booking = currentBooking(key);
  return activeEntriesFor(key)[0] || (booking && {...booking,expires_at:booking.ends_at});
}

async function releaseBooking(booking) {
  if (booking.id < 0 || pending.has(booking.choice)) return false;
  pending.set(booking.choice,"release");
  refreshAllCards();
  try {
    const {error,data} = await mutateBoard({action:"cancel_booking",id:booking.id,user:currentUser},{
      apply() { bookings = bookings.filter(row=>row.id !== booking.id); },
      revert() { bookings.push(booking); },
      confirm() {}
    });
    return !error && data?.length === 1;
  } finally {
    pending.delete(booking.choice);
    refreshEverything();
  }
}

const calendar = $("#calendar");
const reservation = $("#reservation");
const book = $("#book");
const reservationStatus = $("#reservation-status");
const reserve = book.querySelector("[type=submit]");
const cancelReservation = $("#cancel-reservation");
const SLOT_MS = 30 * 60000;
const HOUR_MS = 3600000;
let calendarVersion;
let presetStart;
let selectedBooking;
let savingReservation = false;

book.elements.member.add(new Option("Choose your name",""));
for (const user of USERS) book.elements.member.add(new Option(capitalize(user),user));
for (const h of HOUR_OPTIONS) book.elements.hours.add(new Option(h + "h",h));

function localInput(date) {
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

function dateInTwoDays(date = new Date()) {
  const end = new Date(date);
  end.setHours(0,0,0,0);
  end.setDate(end.getDate()+2);
  return end;
}

function calendarEvents() {
  return [
    ...bookings.filter(row => Date.parse(row.ends_at) > Date.now()).map(row => ({
      row, booking:true, kind:Date.parse(row.starts_at) <= Date.now() ? "active" : "booked",
      start:Date.parse(row.starts_at), end:Date.parse(row.ends_at)
    })),
    ...entries.filter(row => row.choice.startsWith("use_") && isActive(row)).map(row => ({
      row,kind:"active",start:row.expires_at && row.hours
        ? Date.parse(row.expires_at)-row.hours*HOUR_MS : Date.parse(row.created_at),
      end:row.expires_at ? Date.parse(row.expires_at) : Infinity
    }))
  ];
}

function freeFor(events, start, hours) {
  return !events.some(event => start < event.end && start+hours*HOUR_MS > event.start);
}

function bookingStart() {
  const value = book.elements.starts.value;
  return presetStart && localInput(presetStart) === value ? presetStart : new Date(value);
}

function updateReservation() {
  const start = bookingStart();
  const hours = Number(book.elements.hours.value);
  const end = new Date(+start+hours*HOUR_MS);
  $("#reservation-end").textContent = Number.isFinite(+end) ? "Ends " + stamp(end) : "";
  const inRange = start > new Date() && start < dateInTwoDays();
  const events = calendarEvents().filter(event => event.row.choice === book.elements.choice.value);
  const free = inRange && freeFor(events,+start,hours);
  reserve.disabled = savingReservation || !ready || !book.elements.member.value || !free;
  reservationStatus.textContent = !inRange ? "Choose a future time today or tomorrow." :
    !free ? "This overlaps an existing reservation or session. Choose another time or a shorter duration." : "";
  return free;
}

function openReservation(resource, start, events) {
  if (!ready || savingReservation || !(start > new Date()) || !freeFor(events,+start,1)) return;
  selectedBooking = null;
  presetStart = start;
  $("#reservation-title").textContent = "Reserve " + resource.monetLabel;
  $("#reservation-details").hidden = true;
  book.hidden = false;
  book.elements.member.value = currentUser || "";
  book.elements.choice.value = resource.key;
  book.elements.starts.min = localInput(new Date(Math.ceil((Date.now()+1)/60000)*60000));
  book.elements.starts.max = localInput(new Date(+dateInTwoDays()-60000));
  book.elements.starts.value = localInput(start);
  const options = HOUR_OPTIONS.filter(h => h <= DEFAULT_HOURS && freeFor(events,+start,h));
  book.elements.hours.value = String(options.at(-1) || DEFAULT_HOURS);
  updateReservation();
  reservation.showModal();
}

function timeLabel(milliseconds) {
  return new Date(milliseconds).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"});
}

function openEvent(event, resource) {
  selectedBooking = event.booking ? event.row : null;
  $("#reservation-title").textContent = resource.monetLabel + " · " +
    (event.kind === "booked" ? "Reserved" : "In use");
  $("#reservation-summary").textContent = capitalize(event.row.user_name) + " · " +
    stamp(event.start) + " → " + (Number.isFinite(event.end) ? stamp(event.end) : "End unknown");
  reservationStatus.textContent = "";
  book.hidden = true;
  $("#reservation-details").hidden = false;
  cancelReservation.hidden = !selectedBooking || selectedBooking.id < 0 || selectedBooking.user_name !== currentUser;
  cancelReservation.textContent = event.kind === "booked" ? "Cancel reservation" : "End use";
  reservation.showModal();
}

function renderCalendar() {
  const now = new Date();
  const today = new Date(now);
  today.setHours(0,0,0,0);
  const events = calendarEvents();
  const version = JSON.stringify([Math.floor(+now/60000),ready,events.map(event =>
    [event.row.id,event.row.choice,event.row.user_name,event.kind,event.start,event.end])]);
  if (version === calendarVersion) return;
  calendarVersion = version;

  const scroll = Array.from(calendar.querySelectorAll(".calendar-scroll"), pane => pane.scrollTop);
  const focusKey = document.activeElement?.dataset.slot;
  const panes = document.createDocumentFragment();
  for (let offset=0; offset<2; offset++) {
    const day = new Date(today);
    day.setDate(day.getDate()+offset);
    const next = new Date(day);
    next.setDate(day.getDate()+1);
    const steps = Math.ceil((next-day)/SLOT_MS);
    const section = document.createElement("section");
    section.className = "calendar-day";
    const title = document.createElement("h3");
    title.textContent = (offset ? "Tomorrow" : "Today") + " · " +
      day.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"});
    section.append(title);

    const pane = document.createElement("div");
    pane.className = "calendar-scroll";
    const grid = document.createElement("div");
    grid.className = "calendar-grid";
    const header = document.createElement("div");
    header.className = "calendar-head";
    header.append(document.createElement("span"));
    for (const resource of resources) {
      const name = document.createElement("strong");
      name.textContent = resource.monetLabel;
      header.append(name);
    }
    grid.append(header);

    const times = document.createElement("div");
    times.className = "calendar-times";
    for (let i=0; i<steps; i++) {
      const time = document.createElement("div");
      if (i%2 === 0) time.textContent = timeLabel(+day+i*SLOT_MS);
      times.append(time);
    }
    grid.append(times);

    for (const resource of resources) {
      const lane = document.createElement("div");
      lane.className = "calendar-lane";
      const resourceEvents = events.filter(event => event.row.choice === resource.key);
      const occupied = resourceEvents.filter(event => event.end > +day && event.start < +next);
      for (let i=0; i<steps; i++) {
        const start = new Date(+day+i*SLOT_MS);
        const time = timeLabel(start);
        const slot = button("+", () => openReservation(resource,start,resourceEvents));
        slot.className = "calendar-slot";
        slot.dataset.slot = resource.key + "/" + +start;
        slot.disabled = !ready || start <= now || !freeFor(resourceEvents,+start,1);
        slot.setAttribute("aria-label", "Reserve " + resource.monetLabel + " · " + stamp(start));
        slot.title = slot.disabled ? "" : time;
        lane.append(slot);
      }
      for (const event of occupied) {
        const block = button("", () => openEvent(event,resource));
        const who = capitalize(event.row.user_name);
        const range = timeLabel(event.start) + "–" + (Number.isFinite(event.end) ? timeLabel(event.end) : "…");
        block.className = "calendar-event " + event.kind;
        if (event.row.id < 0) block.classList.add("saving");
        if (event.booking) block.classList.add("booking");
        const overlap = occupied.some(other => other !== event && Boolean(other.booking) !== Boolean(event.booking) &&
          other.start < event.end && other.end > event.start);
        if (overlap) block.classList.add("overlap");
        block.style.setProperty("--offset",String((Math.max(event.start,+day)-day)/SLOT_MS));
        block.style.setProperty("--span",String((Math.min(event.end,+next)-Math.max(event.start,+day))/SLOT_MS));
        const person = document.createElement("strong");
        person.textContent = who;
        const span = document.createElement("span");
        span.textContent = range;
        block.append(person,span);
        block.title = (event.row.id < 0 ? "Saving reservation" : event.kind === "booked" ? "Reserved" : "In use") + " · " + who + " · " + range;
        block.setAttribute("aria-label", resource.monetLabel + " · " + block.title);
        lane.append(block);
      }
      grid.append(lane);
    }
    pane.append(grid);
    section.append(pane);
    panes.append(section);
  }
  calendar.replaceChildren(panes);
  calendar.querySelectorAll(".calendar-scroll").forEach((pane,index) => {
    const initialRow = index ? 16 : Math.max(0, Math.floor((now-today)/SLOT_MS)-2);
    pane.scrollTop = scroll[index] ?? initialRow * pane.querySelector(".calendar-slot").offsetHeight;
  });
  if (focusKey) calendar.querySelector('[data-slot="'+focusKey+'"]')?.focus({preventScroll:true});
}

function reservationError(error) {
  if (error?.message?.includes("slot_taken")) return "This slot was just taken or overlaps another booking.";
  if (error?.message?.includes("future_only")) return "Choose a start time in the future.";
  return "Could not save the reservation. Please retry.";
}

$("#close-reservation").onclick = () => { if (!savingReservation) reservation.close(); };
reservation.addEventListener("cancel", event => { if (savingReservation) event.preventDefault(); });
book.addEventListener("input", updateReservation);
book.onsubmit = async event => {
  event.preventDefault();
  if (savingReservation || !updateReservation() || reserve.disabled) return;
  const user = book.elements.member.value;
  const choice = book.elements.choice.value;
  const start = bookingStart().toISOString();
  const hours = Number(book.elements.hours.value);
  const preview = {
    id:--temporaryId,user_name:user,choice,hours,starts_at:start,
    ends_at:new Date(Date.parse(start)+hours*HOUR_MS).toISOString()
  };
  const removePreview = () => { bookings = bookings.filter(row=>row.id !== preview.id); };
  savingReservation = true;
  reservation.close();
  try {
    const {error,data} = await mutateBoard({action:"book",user,choice,start,hours},{
      apply() { bookings.push(preview); },
      revert:removePreview,
      confirm(row) {
        removePreview();
        if (row) bookings.push(row);
      }
    });
    if (error || !data?.length) {
      showToast(reservationError(error));
      return;
    }
    if (user !== currentUser) selectMember(user);
    showToast("Reservation saved.");
  } finally {
    savingReservation = false;
  }
};
cancelReservation.onclick = async () => {
  if (savingReservation || !selectedBooking || selectedBooking.user_name !== currentUser) return;
  savingReservation = true;
  reservation.close();
  try {
    const active = Date.parse(selectedBooking.starts_at) <= Date.now();
    if (await releaseBooking(selectedBooking)) {
      showToast(active ? "Use ended." : "Reservation cancelled.");
    } else showToast("Could not cancel this reservation. Check your connection.");
  } finally {
    savingReservation = false;
  }
};

const queueWrites = new Set();
async function toggleQueue(choice,mine) {
  if (queueWrites.has(choice) || !currentUser) return;
  const member = currentUser;
  const preview = {id:--temporaryId,choice,user_name:member};
  const remove = item => { waiting = waiting.filter(row=>row.id !== item.id); };
  queueWrites.add(choice);
  try {
    const {error,data} = await mutateBoard(mine ? {action:"leave",id:mine.id,user:member} :
      {action:"join",choice,user:member},{
      apply() { if (mine) remove(mine); else waiting.push(preview); },
      revert() { if (mine) waiting.push(mine); else remove(preview); },
      confirm(row) {
        if (!mine) {
          remove(preview);
          if (row) waiting.push(row);
        }
      }
    });
    if (error || !data?.length) showToast("Could not update the waiting list. Please retry.");
  } finally {
    queueWrites.delete(choice);
    renderQueue();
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
    const toggle = button(mine ? "Leave" : "Join", () => toggleQueue(key,mine));
    toggle.disabled = queueWrites.has(key) || !currentUser || (!mine && (!holder || holder.user_name === currentUser));
    line(grid,resource.monetLabel+" · "+(names || "Nobody waiting"),toggle);
    if (holder || !mine) notified.delete(key);
    else if (!notified.has(key)) {
      notified.add(key);
      popup("Waiting list",resource.monetLabel+" is free. Your position is "+(rows.indexOf(mine)+1)+".");
    }
    const manual = findEntry(currentUser,key);
    const booking = currentBooking(key);
    const entry = isActive(manual) ? manual : null;
    const end = Date.parse(entry?.expires_at || (booking?.user_name === currentUser ? booking.ends_at : null));
    const old = reminders.get(key);
    if (old && (old.end !== end || end <= Date.now())) {
      old.item.remove();
      reminders.delete(key);
      updateTitle();
    }
    if (end > Date.now() && end-Date.now() <= 900000 && !reminders.has(key)) {
      const longer = entry && HOUR_OPTIONS.find(h => h > entry.hours);
      const extend = longer && button("Extend to "+longer+"h total",() => {
        const live = findEntry(currentUser,key);
        if (!isActive(live) || Date.parse(live.expires_at)!==end) return;
        save(resource,"resize",longer,live.comment || "");
      });
      const item = popup(resource.monetLabel,(entry ? "Your session ends at " : "Your reservation ends at ") + stamp(end)+
        (entry && !longer ? ". Maximum duration reached." : "."),extend);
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
    const now = Date.now();
    const start = Date.parse(r.started_at);
    const end = Date.parse(r.released_at || r.planned_end);
    const upcoming = start > now;
    const mins = Math.max(0,Math.floor((Math.min(now,end)-start)/60000));
    const booked = r.source === "booking";
    const status = upcoming ? "Reserved" : end > now ? "In use" :
      r.released_at ? "Released" : "Completed";
    const duration = upcoming ? "" : " · "+Math.floor(mins/60)+"h "+mins%60+"m";
    const row = line(panel,label(r.choice)+" · "+capitalize(r.user_name)+" · "+stamp(start)+" → "+
      stamp(end)+duration+" · "+status+(booked && !upcoming ? " (reservation)" : ""));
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

function renderIdentity() {
  document.querySelectorAll(".user-btn").forEach(button => {
    const selected = button.dataset.user === currentUser;
    button.classList.toggle("selected",selected);
    button.setAttribute("aria-pressed",String(selected));
  });
}

function selectMember(user) {
  if (pending.size) return showToast("Wait for the current save.");
  currentUser = user;
  localStorage.setItem("monet_current_user",currentUser);
  notified.clear();
  for (const reminder of reminders.values()) reminder.item.remove();
  reminders.clear();
  updateTitle();
  renderIdentity();
  refreshEverything();
  updateSend();
  loadEntries();
}

document.querySelectorAll(".user-btn").forEach(button => {
  button.onclick = () => selectMember(button.dataset.user);
});

renderIdentity();
startBoard();
updateSend();
