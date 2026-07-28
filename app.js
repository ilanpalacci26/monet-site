// ---- Config -------------------------------------------------------------

const USERS = ["janos", "ilanh", "ilanp", "moshe"];

const CHOICES = [
  { key: "use_monet1", label: "Using Monet 1", badge: "In use", variant: "use" },
  { key: "use_monet2", label: "Using Monet 2", badge: "In use", variant: "use" },
  { key: "need_monet1", label: "Need Monet 1", badge: "Needed", variant: "need" },
  { key: "need_monet2", label: "Need Monet 2", badge: "Needed", variant: "need" },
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
  return entry && new Date(entry.expires_at).getTime() > Date.now();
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
  const totalMin = Math.ceil(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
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

  card.innerHTML = `
    <h2 class="choice-title">${choice.label} <span class="badge">${choice.badge}</span></h2>
    <div class="my-toggle-row">
      <label class="checkbox-wrap">
        <input type="checkbox" class="my-checkbox" />
        <span>I'm in</span>
      </label>
      <select class="hours-select">
        ${HOUR_OPTIONS.map((h) => `<option value="${h}">${h}h</option>`).join("")}
      </select>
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
      await upsertEntry(choice.key, Number(hoursSelect.value), commentInput.value.trim());
    } else {
      await deleteEntry(choice.key);
    }
  });

  hoursSelect.addEventListener("change", async () => {
    const mine = findEntry(currentUser, choice.key);
    if (isActive(mine)) {
      await upsertEntry(choice.key, Number(hoursSelect.value), mine.comment || "");
    }
  });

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

    if (document.activeElement !== hoursSelect) {
      hoursSelect.value = mineActive ? String(mine.hours) : String(drafts[choice.key]?.hours || 1);
    }
    if (document.activeElement !== commentInput) {
      commentInput.value = mineActive ? mine.comment || "" : drafts[choice.key]?.comment || "";
    }

    const active = activeEntriesFor(choice.key);
    list.innerHTML = active
      .map((e) => {
        const safeName = capitalize(e.user_name);
        const safeComment = e.comment ? escapeHtml(e.comment) : "";
        return `
          <li class="active-item">
            <div class="row1">
              <span>${safeName}</span>
              <span class="timer" data-expires="${e.expires_at}">${formatRemaining(e.expires_at)}</span>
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

// ---- Data operations --------------------------------------------------

async function upsertEntry(choiceKey, hours, comment) {
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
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

async function loadEntries() {
  const { data, error } = await db.from("monet_entries").select("*");
  if (error) {
    console.error(error);
    showToast("Could not load data.");
    return;
  }
  entries = data || [];
  if (!boardScreen.classList.contains("hidden")) refreshAllCards();
}

function applyRealtimeChange(payload) {
  if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
    const idx = entries.findIndex((e) => e.id === payload.new.id);
    if (idx >= 0) entries[idx] = payload.new;
    else entries.push(payload.new);
  } else if (payload.eventType === "DELETE") {
    entries = entries.filter((e) => e.id !== payload.old.id);
  }
  if (!boardScreen.classList.contains("hidden")) refreshAllCards();
}

db.channel("monet_entries_changes")
  .on("postgres_changes", { event: "*", schema: "public", table: "monet_entries" }, applyRealtimeChange)
  .subscribe();

// Tick every 30s to update countdowns and auto-uncheck expired entries visually
setInterval(() => {
  if (!boardScreen.classList.contains("hidden")) refreshAllCards();
}, 30000);
// Faster tick just for the timer text on active items
setInterval(() => {
  document.querySelectorAll(".timer[data-expires]").forEach((el) => {
    el.textContent = formatRemaining(el.dataset.expires);
  });
}, 5000);

// ---- Boot -----------------------------------------------------------------

loadEntries();
if (currentUser && USERS.includes(currentUser)) {
  showBoardScreen();
} else {
  currentUser = null;
  showIdentityScreen();
}
