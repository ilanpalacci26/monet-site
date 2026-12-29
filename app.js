// ---- Config -------------------------------------------------------------

const USERS = ["ilanh", "ilanp", "moshe"];

const CHOICES = [
  { key: "use_monet1", label: "Using Monet 1", badge: "In use", variant: "use", monetKey: "monet1", monetLabel: "Monet 1" },
  { key: "use_monet2", label: "Using Monet 2", badge: "In use", variant: "use", monetKey: "monet2", monetLabel: "Monet 2" },
  { key: "need_one", label: "Need 1 Monet", badge: "Needed", variant: "need", needLabel: "1 Monet" },
  { key: "need_both", label: "Need Both Monets", badge: "Needed", variant: "need", needLabel: "both Monets" },
];

const HOUR_OPTIONS = [1, 2, 3, 4, 6, 8, 12, 24];

const DEFAULT_HOURS = 6;

// ---- Supabase client ------------------------------------------------------

const BOARD_API = "/.netlify/functions/monet-board";

async function boardRequest(params,action) {
  try {
    const response = await fetch(BOARD_API+(params ? "?"+params : ""),action ? {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(action)
    } : {cache:"no-store"});
    const data = await response.json();
    return response.ok ? data : {error:{message:data.error}};
  } catch {
    return {error:{message:"unavailable"}};
  }
}

// ---- State ----------------------------------------------------------------

let entries = [];          // all rows from monet_entries
let lastUsed = {};         // monet_key -> { user_name, comment, updated_at }
const savedUser = localStorage.getItem("monet_current_user");
let currentUser = USERS.includes(savedUser) ? savedUser : null;
let ready = false;
const pending = new Map();
const drafts = {};         // choiceKey -> { comment, hours } local draft before checking

// ---- DOM refs ---------------------------------------------------------

const choiceGrid = document.getElementById("choice-grid");
const toastEl = document.getElementById("toast");
const needBanner = document.getElementById("need-banner");
const monetStatusBar = document.getElementById("monet-status-bar");

// ---- Helpers ------------------------------------------------------------

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 3000);
}

function isActive(entry) {
  if (!entry) return false;
  if (!entry.expires_at) return true; // Legacy status set
  return new Date(entry.expires_at).getTime() > Date.now();
}

function findEntry(user, choiceKey) {
  return entries.find((e) => e.user_name === user && e.choice === choiceKey);
}

function activeEntriesFor(choiceKey) {
  return entries
    .filter((e) => e.choice === choiceKey && isActive(e))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

function formatRemaining(expiresAt) {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return "expired";
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s)}s left`;
  if (m > 0) return `${m}m ${pad(s)}s left`;
  return `${s}s left`;
}

function formatAgo(dateStr) {
  const ms = Date.now() - new Date(dateStr).getTime();
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s ago`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m ago`;
  const totalH = Math.floor(totalMin / 60);
  if (totalH < 24) return `${totalH}h ago`;
  const totalD = Math.floor(totalH / 24);
  return `${totalD}d ago`;
}

// ---- Board rendering ------------------------------------------------------

function buildCardSkeleton(choice) {
  const card = document.createElement("div");
  card.className = `choice-card variant-${choice.variant}`;
  card.dataset.choice = choice.key;

  const hoursMarkup = `
    <select class="hours-select" required aria-label="Duration for ${choice.label}">
      ${HOUR_OPTIONS.map(h => `<option value="${h}" ${h === DEFAULT_HOURS ? "selected" : ""}>${h}h</option>`).join("")}
    </select>`;

  const lastUsedMarkup = choice.monetKey ? `<div class="last-used"></div>` : "";

  card.innerHTML = `
    <h2 class="choice-title">${choice.label} <span class="badge">${choice.badge}</span></h2>
    ${lastUsedMarkup}
    <div class="my-toggle-row">
      <label class="checkbox-wrap">
        <input type="checkbox" class="my-checkbox" />
        <span>I'm in</span>
      </label>
      ${hoursMarkup}
    </div>
    <textarea class="comment-input" maxlength="500" placeholder="Add a comment (optional)"></textarea>
    <p class="pick-name-hint muted">Select your name above to update your own status.</p>
    <ul class="active-list"></ul>
  `;
  return card;
}

function renderBoard() {
  choiceGrid.innerHTML = "";
  CHOICES.forEach((choice) => {
    const card = buildCardSkeleton(choice);
    choiceGrid.appendChild(card);
    wireCard(card, choice);
  });

  refreshAllCards();
}

function wireCard(card, choice) {
  const checkbox = card.querySelector(".my-checkbox");
  const hoursSelect = card.querySelector(".hours-select");
  const commentInput = card.querySelector(".comment-input");

  let debounceTimer;
  checkbox.addEventListener("change", () => {
    clearTimeout(debounceTimer);
    const booking = currentBooking(choice.key);
    if (!checkbox.checked && booking?.user_name === currentUser &&
        !isActive(findEntry(currentUser,choice.key))) {
      releaseBooking(booking);
    } else {
      save(choice, checkbox.checked ? "start" : "release", Number(hoursSelect.value), commentInput.value.trim());
    }
  });

  hoursSelect.addEventListener("change", () => {
    if (!currentUser) return;
    const hours = Number(hoursSelect.value);
    if (isActive(findEntry(currentUser, choice.key))) {
      clearTimeout(debounceTimer);
      save(choice, "resize", hours, commentInput.value.trim());
    } else {
      draft(choice).hours = hours;
    }
  });

  commentInput.addEventListener("input", () => {
    const user = currentUser;
    const entry = findEntry(user, choice.key);
    clearTimeout(debounceTimer);
    if (!isActive(entry)) {
      draft(choice).comment = commentInput.value;
      return;
    }
    const comment = commentInput.value.trim();
    debounceTimer = setTimeout(function commitComment() {
      if (pending.get(choice.key) === "comment") {
        debounceTimer = setTimeout(commitComment, 200);
        return;
      }
      const latest = findEntry(user, choice.key);
      if (user === currentUser && isActive(latest) && latest.id === entry.id && latest.created_at === entry.created_at) {
        save(choice, "comment", null, comment);
      }
    }, 700);
  });
}

function draft(choice) {
  return drafts[currentUser + ":" + choice.key] ??= {};
}

function intervalLabel(entry) {
  const format = date => date.toLocaleString("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"
  });
  if (!entry.expires_at) return "Legacy status · end unknown";
  const end = new Date(entry.expires_at);
  return format(new Date(end - entry.hours * 3600000)) + " → " + format(end);
}

function refreshAllCards() {
  CHOICES.forEach((choice) => {
    const card = choiceGrid.querySelector(`[data-choice="${choice.key}"]`);
    if (!card) return;

    const checkbox = card.querySelector(".my-checkbox");
    const hoursSelect = card.querySelector(".hours-select");
    const commentInput = card.querySelector(".comment-input");
    const list = card.querySelector(".active-list");
    const hint = card.querySelector(".pick-name-hint");
    const lastUsedEl = card.querySelector(".last-used");

    const mine = currentUser ? findEntry(currentUser, choice.key) : null;
    const mineActive = isActive(mine);
    const hasUser = Boolean(currentUser);

    const holder = choice.monetKey ? occupant(choice.key) : null;
    const blockedByOther = Boolean(holder && holder.user_name !== currentUser);

    const booking = choice.monetKey ? currentBooking(choice.key) : null;
    const bookedByMe = booking?.user_name === currentUser && !mineActive;
    checkbox.checked = mineActive || bookedByMe;
    checkbox.disabled = !ready || pending.has(choice.key) || !hasUser || blockedByOther;
    if (hoursSelect) hoursSelect.disabled = !ready || pending.has(choice.key) || !hasUser || blockedByOther || bookedByMe;
    commentInput.disabled = !ready || (pending.has(choice.key) && pending.get(choice.key) !== "comment") || !hasUser || blockedByOther || bookedByMe;

    if (!hasUser) {
      hint.textContent = "Select your name above to update your own status.";
      hint.classList.remove("hidden");
    } else if (blockedByOther) {
      hint.textContent = `${capitalize(holder.user_name)} has this slot — wait until they're done.`;
      hint.classList.remove("hidden");
    } else if (bookedByMe) {
      hint.textContent = "Your reservation is in use. Uncheck to end it early.";
      hint.classList.remove("hidden");
    } else {
      hint.classList.add("hidden");
    }

    if (hoursSelect && document.activeElement !== hoursSelect) {
      const val = mineActive ? mine.hours : bookedByMe ? booking.hours : draft(choice).hours;
      hoursSelect.value = String(val || DEFAULT_HOURS);
    }
    if (document.activeElement !== commentInput) {
      commentInput.value = mineActive ? mine.comment || "" : draft(choice).comment || "";
    }

    if (lastUsedEl) {
      const lu = latestUse(choice);
      if (lu) {
        const safeComment = lu.comment ? ` — "${escapeHtml(lu.comment)}"` : "";
        lastUsedEl.innerHTML = `Last used by <strong>${escapeHtml(capitalize(lu.user_name))}</strong> <span class="ago" data-at="${lu.updated_at}">${formatAgo(lu.updated_at)}</span>${safeComment}`;
      } else {
        lastUsedEl.innerHTML = `<span class="muted">No one has used this yet.</span>`;
      }
    }

    const active = activeEntriesFor(choice.key);
    if (!active.length && booking) active.push({...booking, expires_at:booking.ends_at});
    list.innerHTML = active
      .map((e) => {
        const safeName = capitalize(e.user_name);
        const safeComment = e.comment ? escapeHtml(e.comment) : "";
        const timer = e.expires_at
          ? `<span class="timer" data-expires="${e.expires_at}">${formatRemaining(e.expires_at)}</span>`
          : `<span class="no-limit-tag">Legacy status</span>`;
        return `
          <li class="active-item">
            <div class="row1">
              <span>${safeName}</span>
              ${timer}
            </div>
            <div class="window">${intervalLabel(e)}</div>
            ${safeComment ? `<div class="comment-text">"${safeComment}"</div>` : ""}
          </li>
        `;
      })
      .join("");
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// ---- Monet status bar ------------------------------------------------------

function renderMonetStatusBar() {
  const useChoices = CHOICES.filter((c) => c.variant === "use");
  monetStatusBar.innerHTML = useChoices
    .map((choice) => {
      const holder = occupant(choice.key);
      const free = !holder;
      const lu = latestUse(choice);
      const subParts = [];
      if (!free) subParts.push(`${capitalize(holder.user_name)} · ${intervalLabel(holder)}`);
      if (free && lu) {
        subParts.push(
          `Last used by ${escapeHtml(capitalize(lu.user_name))} · <span class="ago" data-at="${lu.updated_at}">${formatAgo(lu.updated_at)}</span>`
        );
      } else if (free) {
        subParts.push("Never used yet");
      }
      return `
        <div class="monet-pill ${free ? "status-free" : "status-busy"}">
          <span class="dot"></span>
          <div class="monet-pill-text">
            <span class="monet-pill-title">${choice.monetLabel}</span>
            <span class="monet-pill-sub">${subParts.join(" · ")}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

// ---- Need banner ------------------------------------------------------

function renderNeedBanner() {
  const needChoices = CHOICES.filter((c) => c.variant === "need");
  const lines = [];
  needChoices.forEach((choice) => {
    activeEntriesFor(choice.key).forEach((e) => {
      lines.push({ needLabel: choice.needLabel, user: e.user_name, comment: e.comment });
    });
  });

  if (lines.length === 0) {
    needBanner.classList.add("hidden");
    needBanner.innerHTML = "";
    return;
  }

  needBanner.classList.remove("hidden");
  needBanner.innerHTML = `
    <div class="need-banner-inner">
      ${lines
        .map(
          (l) => `
        <div class="need-banner-line">
          ⚠ <span class="who">${capitalize(l.user)}</span> needs <strong>${l.needLabel}</strong>
          ${l.comment ? `<span class="cmt">— "${escapeHtml(l.comment)}"</span>` : ""}
        </div>
      `
        )
        .join("")}
    </div>
  `;
}

// ---- Data operations --------------------------------------------------

let boardWrites = 0;
let temporaryId = 0;

async function mutateBoard(action,{apply,revert,confirm}) {
  boardWrites++;
  revision++;
  try {
    apply();
    refreshEverything();
    const result = await boardRequest(null,action);
    if (result.error || !result.data?.length) revert();
    else confirm(result.data[0].row);
    return result;
  } finally {
    boardWrites--;
    refreshEverything();
    if (!boardWrites) void loadEntries();
  }
}

async function save(choice, action, hours, comment) {
  const user = currentUser;
  const mine = findEntry(user, choice.key);
  if (!ready || !user || pending.has(choice.key)) return;
  const start = action === "start";
  const held = choice.monetKey && occupant(choice.key);
  const occupied = held && held.user_name !== user;
  if (start ? isActive(mine) || occupied : !isActive(mine)) {
    refreshEverything();
    return;
  }
  const now = new Date();
  const values = { comment: comment || null };
  if (start || action === "resize") {
    if (!HOUR_OPTIONS.includes(hours)) {
      showToast("Choose a duration.");
      refreshEverything();
      return;
    }
    const since = start ? now.getTime() : Date.parse(mine.expires_at) - mine.hours * 3600000;
    const end = since + hours * 3600000;
    if (end <= now.getTime() || !Number.isFinite(end)) {
      showToast("Choose a longer duration or uncheck to release.");
      document.activeElement.blur();
      refreshEverything();
      return;
    }
    values.hours = hours;
  }
  const booking = action === "release" ? currentBooking(choice.key) : null;
  const setEntry = row => {
    entries = entries.filter(e=>e.choice !== choice.key || e.user_name !== user);
    if (row) entries.push(row);
  };
  const preview = action === "release" ? null : {
    ...mine, id:mine?.id ?? --temporaryId, user_name:user, choice:choice.key, ...values,
    created_at:start ? now.toISOString() : mine.created_at,
    updated_at:now.toISOString()
  };
  if (start || action === "resize") {
    const since = start ? +now : Date.parse(mine.expires_at)-mine.hours*3600000;
    preview.expires_at = new Date(since+hours*3600000).toISOString();
  }
  const releaseReservation = booking?.user_name === user;
  pending.set(choice.key,action);
  try {
    const {error,data} = await mutateBoard({
      action:"entry",mode:action,user,choice:choice.key,
      id:mine?.id,updatedAt:mine?.updated_at,...values
    },{
      apply() {
        setEntry(preview);
        if (releaseReservation) bookings = bookings.filter(b=>b.id !== booking.id);
      },
      revert() {
        setEntry(mine);
        if (releaseReservation) bookings.push(booking);
      },
      confirm(row) { if (preview && row) setEntry(row); }
    });
    if (error || data?.length !== 1) {
      showToast(error?.message?.includes("slot_taken") ? "Overlaps a reservation. Choose a shorter duration." : error?.message?.includes("monet_already_in_use")
        ? "Already in use." : "Status changed or save failed. Check and retry.");
    } else {
      delete drafts[user + ":" + choice.key];
    }
  } finally {
    pending.delete(choice.key);
    refreshAllCards();
  }
}

// ---- Initial load + realtime ------------------------------------------

function refreshEverything() {
  refreshAllCards();
  renderNeedBanner();
  if (ready) {
    renderMonetStatusBar();
    renderTeam();
  }
}

let revision = 0;
let latestBookedUse = {};
async function loadEntries() {
  if (boardWrites) return;
  const token = ++revision;
  const params = new URLSearchParams({history:historyOffset});
  if (currentUser) params.set("user",currentUser);
  const after = latestMessageId();
  if (after) params.set("after",after);
  const result = await boardRequest(params);
  if (token !== revision) return;
  ready = !result.error;
  if (!ready) {
    refreshAllCards();
    monetStatusBar.textContent = "Status unavailable · retrying…";
    document.querySelector("#presence").textContent = "Presence unavailable";
    if (!after) document.querySelector("#chat-empty").textContent = "Could not load messages. Retrying…";
    return;
  }
  const {entries:rows,last_used:last,bookings:slots,waiting:queue,history:logs,last_booked:lastBooked} = result;
  displayMessages(result.messages);
  document.querySelector("#presence").textContent = "Online · " +
    (result.online.map(capitalize).join(", ") || "—");
  entries = rows;
  lastUsed = Object.fromEntries(last.map(row => [row.monet_key, row]));
  bookings = slots;
  waiting = queue;
  historyRows = logs;
  latestBookedUse = Object.fromEntries(lastBooked.map(row => [row.choice,row]));
  refreshEverything();
}

function latestUse(choice) {
  let latest = lastUsed[choice.monetKey];
  const completedBooking = latestBookedUse[choice.key];
  if (completedBooking && (!latest || Date.parse(completedBooking.updated_at) > Date.parse(latest.updated_at))) {
    latest = completedBooking;
  }
  for (const booking of bookings) {
    if (booking.choice === choice.key && Date.parse(booking.ends_at) <= Date.now() &&
        (!latest || Date.parse(booking.ends_at) > Date.parse(latest.updated_at))) {
      latest = {...booking,updated_at:booking.ends_at};
    }
  }
  for (const row of entries) {
    if (row.choice !== choice.key || isActive(row)) continue;
    if (!latest || Date.parse(row.expires_at) > Date.parse(latest.updated_at)) {
      latest = { ...row, updated_at: row.expires_at };
    }
  }
  return latest;
}

function startBoard() {
  renderBoard();
  loadEntries();
  let lastInteraction = Date.now();
  const idleLimit = 15*60*1000;
  const resume = () => {
    lastInteraction = Date.now();
    if (!document.hidden) loadEntries();
  };
  const noticeActivity = () => {
    if (Date.now()-lastInteraction >= idleLimit) resume();
    else lastInteraction = Date.now();
  };
  window.addEventListener("online",resume);
  window.addEventListener("focus",resume);
  document.addEventListener("visibilitychange",() => { if (!document.hidden) resume(); });
  for (const event of ["pointerdown","keydown","scroll"]) {
    window.addEventListener(event,noticeActivity,{passive:true});
  }
  setInterval(() => {
    if (!document.hidden && Date.now()-lastInteraction < idleLimit) loadEntries();
  },30000);
  setInterval(refreshEverything, 5000);
}

// Per-second countdown text update on visible timers
setInterval(() => {
  document.querySelectorAll(".timer[data-expires]").forEach((el) => {
    el.textContent = formatRemaining(el.dataset.expires);
  });
  document.querySelectorAll(".ago[data-at]").forEach((el) => {
    el.textContent = formatAgo(el.dataset.at);
  });
}, 1000);
