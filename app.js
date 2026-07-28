// ---- Config -------------------------------------------------------------

const USERS = ["janos", "ilanh", "ilanp", "moshe"];

const CHOICES = [
  { key: "use_monet1", label: "Using Monet 1", badge: "In use", variant: "use", monet: "Monet 1", hasTimer: true },
  { key: "use_monet2", label: "Using Monet 2", badge: "In use", variant: "use", monet: "Monet 2", hasTimer: true },
  { key: "need_monet1", label: "Need Monet 1", badge: "Needed", variant: "need", monet: "Monet 1", hasTimer: false },
  { key: "need_monet2", label: "Need Monet 2", badge: "Needed", variant: "need", monet: "Monet 2", hasTimer: false },
];

const HOUR_OPTIONS = [1, 2, 3, 4, 6, 8, 12, 24];

const STORAGE_KEY = "monet_current_user";

// ---- Supabase client ------------------------------------------------------

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ---- State ----------------------------------------------------------------

let entries = [];          // all rows from monet_entries
let currentUser = localStorage.getItem(STORAGE_KEY) || null;
const drafts = {};         // choiceKey -> { comment, hours } local draft before checking

// ---- DOM refs ---------------------------------------------------------

const identityScreen = document.getElementById("identity-screen");
const boardScreen = document.getElementById("board-screen");
const whoBox = document.getElementById("who-box");
const whoName = document.getElementById("who-name");
const choiceGrid = document.getElementById("choice-grid");
const toastEl = document.getElementById("toast");
const needBanner = document.getElementById("need-banner");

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
  if (!entry.expires_at) return true; // no time limit set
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

// ---- Identity screen ------------------------------------------------------

function showIdentityScreen() {
  identityScreen.classList.remove("hidden");
  boardScreen.classList.add("hidden");
  whoBox.classList.add("hidden");
}

function showBoardScreen() {
  identityScreen.classList.add("hidden");
  boardScreen.classList.remove("hidden");
  whoBox.classList.remove("hidden");
  whoName.textContent = capitalize(currentUser);
  renderBoard();
}

document.querySelectorAll(".user-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentUser = btn.dataset.user;
    localStorage.setItem(STORAGE_KEY, currentUser);
    showBoardScreen();
  });
});

document.getElementById("switch-user-btn").addEventListener("click", () => {
  currentUser = null;
  localStorage.removeItem(STORAGE_KEY);
  showIdentityScreen();
});

// ---- Board rendering ------------------------------------------------------

function buildCardSkeleton(choice) {
  const card = document.createElement("div");
  card.className = `choice-card variant-${choice.variant}`;
  card.dataset.choice = choice.key;

  const hoursMarkup = choice.hasTimer
    ? `
      <select class="hours-select">
        <option value="">No time limit</option>
        ${HOUR_OPTIONS.map((h) => `<option value="${h}">${h}h</option>`).join("")}
      </select>
    `
    : "";

  card.innerHTML = `
    <h2 class="choice-title">${choice.label} <span class="badge">${choice.badge}</span></h2>
    <div class="my-toggle-row">
      <label class="checkbox-wrap">
        <input type="checkbox" class="my-checkbox" />
        <span>I'm in</span>
      </label>
      ${hoursMarkup}
    </div>
    <textarea class="comment-input" placeholder="Add a comment (optional)"></textarea>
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

  checkbox.addEventListener("change", async () => {
    if (checkbox.checked) {
      const hours = choice.hasTimer && hoursSelect.value ? Number(hoursSelect.value) : null;
      await upsertEntry(choice.key, hours, commentInput.value.trim());
    } else {
      await deleteEntry(choice.key);
    }
  });

  if (hoursSelect) {
    hoursSelect.addEventListener("change", async () => {
      const mine = findEntry(currentUser, choice.key);
      if (isActive(mine)) {
        const hours = hoursSelect.value ? Number(hoursSelect.value) : null;
        await upsertEntry(choice.key, hours, mine.comment || "");
      }
    });
  }

  let debounceTimer;
  commentInput.addEventListener("input", () => {
    drafts[choice.key] = { ...(drafts[choice.key] || {}), comment: commentInput.value };
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      const mine = findEntry(currentUser, choice.key);
      if (isActive(mine)) {
        await upsertEntry(choice.key, mine.hours, commentInput.value.trim());
      }
    }, 700);
  });
}

function refreshAllCards() {
  CHOICES.forEach((choice) => {
    const card = choiceGrid.querySelector(`[data-choice="${choice.key}"]`);
    if (!card) return;

    const checkbox = card.querySelector(".my-checkbox");
    const hoursSelect = card.querySelector(".hours-select");
    const commentInput = card.querySelector(".comment-input");
    const list = card.querySelector(".active-list");

    const mine = findEntry(currentUser, choice.key);
    const mineActive = isActive(mine);

    checkbox.checked = mineActive;

    if (hoursSelect && document.activeElement !== hoursSelect) {
      const val = mineActive ? mine.hours : drafts[choice.key]?.hours;
      hoursSelect.value = val ? String(val) : "";
    }
    if (document.activeElement !== commentInput) {
      commentInput.value = mineActive ? mine.comment || "" : drafts[choice.key]?.comment || "";
    }

    const active = activeEntriesFor(choice.key);
    list.innerHTML = active
      .map((e) => {
        const safeName = capitalize(e.user_name);
        const safeComment = e.comment ? escapeHtml(e.comment) : "";
        const timer = e.expires_at
          ? `<span class="timer" data-expires="${e.expires_at}">${formatRemaining(e.expires_at)}</span>`
          : `<span class="no-limit-tag">no time limit</span>`;
        return `
          <li class="active-item">
            <div class="row1">
              <span>${safeName}</span>
              ${timer}
            </div>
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

// ---- Need banner ------------------------------------------------------

function renderNeedBanner() {
  const needChoices = CHOICES.filter((c) => c.variant === "need");
  const lines = [];
  needChoices.forEach((choice) => {
    activeEntriesFor(choice.key).forEach((e) => {
      lines.push({ monet: choice.monet, user: e.user_name, comment: e.comment });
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
          ⚠ <span class="who">${capitalize(l.user)}</span> needs <strong>${l.monet}</strong>
          ${l.comment ? `<span class="cmt">— "${escapeHtml(l.comment)}"</span>` : ""}
        </div>
      `
        )
        .join("")}
    </div>
  `;
}

// ---- Data operations --------------------------------------------------

async function upsertEntry(choiceKey, hours, comment) {
  const expiresAt = hours ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null;
  const { error } = await db.from("monet_entries").upsert(
    {
      user_name: currentUser,
      choice: choiceKey,
      hours,
      comment: comment || null,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_name,choice" }
  );
  if (error) {
    console.error(error);
    showToast("Could not save — please retry.");
  }
}

async function deleteEntry(choiceKey) {
  const { error } = await db
    .from("monet_entries")
    .delete()
    .match({ user_name: currentUser, choice: choiceKey });
  if (error) {
    console.error(error);
    showToast("Could not update — please retry.");
  }
}

// ---- Initial load + realtime ------------------------------------------

function refreshEverything() {
  if (!boardScreen.classList.contains("hidden")) refreshAllCards();
  renderNeedBanner();
}

async function loadEntries() {
  const { data, error } = await db.from("monet_entries").select("*");
  if (error) {
    console.error(error);
    showToast("Could not load data.");
    return;
  }
  entries = data || [];
  refreshEverything();
}

function applyRealtimeChange(payload) {
  if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
    const idx = entries.findIndex((e) => e.id === payload.new.id);
    if (idx >= 0) entries[idx] = payload.new;
    else entries.push(payload.new);
  } else if (payload.eventType === "DELETE") {
    entries = entries.filter((e) => e.id !== payload.old.id);
  }
  refreshEverything();
}

db.channel("monet_entries_changes")
  .on("postgres_changes", { event: "*", schema: "public", table: "monet_entries" }, applyRealtimeChange)
  .subscribe();

// Full re-render every 5s (catches expirations, refreshes banner)
setInterval(refreshEverything, 5000);

// Per-second countdown text update on visible timers
setInterval(() => {
  document.querySelectorAll(".timer[data-expires]").forEach((el) => {
    el.textContent = formatRemaining(el.dataset.expires);
  });
}, 1000);

// ---- Boot -----------------------------------------------------------------

loadEntries();
if (currentUser && USERS.includes(currentUser)) {
  showBoardScreen();
} else {
  currentUser = null;
  showIdentityScreen();
}
