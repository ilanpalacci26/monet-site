// ---- Config -------------------------------------------------------------

const USERS = ["janos", "ilanh", "ilanp", "moshe"];

const CHOICES = [
  { key: "use_monet1", label: "Using Monet 1", badge: "In use", variant: "use", monetKey: "monet1", monetLabel: "Monet 1", hasTimer: true },
  { key: "use_monet2", label: "Using Monet 2", badge: "In use", variant: "use", monetKey: "monet2", monetLabel: "Monet 2", hasTimer: true },
  { key: "need_one", label: "Need 1 Monet", badge: "Needed", variant: "need", needLabel: "1 Monet", hasTimer: false },
  { key: "need_both", label: "Need Both Monets", badge: "Needed", variant: "need", needLabel: "both Monets", hasTimer: false },
];

const HOUR_OPTIONS = [1, 2, 3, 4, 6, 8, 12, 24];

const STORAGE_KEY = "monet_current_user";

// ---- Supabase client ------------------------------------------------------

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ---- State ----------------------------------------------------------------

let entries = [];          // all rows from monet_entries
let lastUsed = {};         // monet_key -> { user_name, comment, updated_at }
let currentUser = localStorage.getItem(STORAGE_KEY) || null;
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

// ---- Identity bar ----------------------------------------------------

function renderIdentityBar() {
  document.querySelectorAll(".user-btn").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.user === currentUser);
  });
}

document.querySelectorAll(".user-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentUser = btn.dataset.user;
    localStorage.setItem(STORAGE_KEY, currentUser);
    renderIdentityBar();
    refreshAllCards();
  });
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
    <textarea class="comment-input" placeholder="Add a comment (optional)"></textarea>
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
  renderIdentityBar();
  refreshAllCards();
}

function wireCard(card, choice) {
  const checkbox = card.querySelector(".my-checkbox");
  const hoursSelect = card.querySelector(".hours-select");
  const commentInput = card.querySelector(".comment-input");

  checkbox.addEventListener("change", async () => {
    if (!currentUser) {
      checkbox.checked = false;
      showToast("Pick your name first.");
      return;
    }
    if (checkbox.checked) {
      if (choice.variant === "use") {
        const holder = activeEntriesFor(choice.key)[0];
        if (holder && holder.user_name !== currentUser) {
          checkbox.checked = false;
          showToast(`${capitalize(holder.user_name)} is already using ${choice.monetLabel}.`);
          return;
        }
      }
      const hours = choice.hasTimer && hoursSelect.value ? Number(hoursSelect.value) : null;
      const ok = await upsertEntry(choice, hours, commentInput.value.trim());
      if (!ok) checkbox.checked = false;
    } else {
      await deleteEntry(choice, commentInput.value.trim());
    }
  });

  if (hoursSelect) {
    hoursSelect.addEventListener("change", async () => {
      if (!currentUser) return;
      const mine = findEntry(currentUser, choice.key);
      if (isActive(mine)) {
        const hours = hoursSelect.value ? Number(hoursSelect.value) : null;
        await upsertEntry(choice, hours, mine.comment || "");
      }
    });
  }

  let debounceTimer;
  commentInput.addEventListener("input", () => {
    drafts[choice.key] = { ...(drafts[choice.key] || {}), comment: commentInput.value };
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      if (!currentUser) return;
      const mine = findEntry(currentUser, choice.key);
      if (isActive(mine)) {
        await upsertEntry(choice, mine.hours, commentInput.value.trim());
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
    const hint = card.querySelector(".pick-name-hint");
    const lastUsedEl = card.querySelector(".last-used");

    const mine = currentUser ? findEntry(currentUser, choice.key) : null;
    const mineActive = isActive(mine);
    const hasUser = Boolean(currentUser);

    const holder = choice.variant === "use" ? activeEntriesFor(choice.key)[0] : null;
    const blockedByOther = Boolean(holder && holder.user_name !== currentUser);

    checkbox.checked = mineActive;
    checkbox.disabled = !hasUser || blockedByOther;
    if (hoursSelect) hoursSelect.disabled = !hasUser || blockedByOther;
    commentInput.disabled = !hasUser || blockedByOther;

    if (!hasUser) {
      hint.textContent = "Select your name above to update your own status.";
      hint.classList.remove("hidden");
    } else if (blockedByOther) {
      hint.textContent = `${capitalize(holder.user_name)} is currently using this — wait until they're done.`;
      hint.classList.remove("hidden");
    } else {
      hint.classList.add("hidden");
    }

    if (hoursSelect && document.activeElement !== hoursSelect) {
      const val = mineActive ? mine.hours : drafts[choice.key]?.hours;
      hoursSelect.value = val ? String(val) : "";
    }
    if (document.activeElement !== commentInput) {
      commentInput.value = mineActive ? mine.comment || "" : drafts[choice.key]?.comment || "";
    }

    if (lastUsedEl) {
      const lu = lastUsed[choice.monetKey];
      if (lu) {
        const safeComment = lu.comment ? ` — "${escapeHtml(lu.comment)}"` : "";
        lastUsedEl.innerHTML = `Last used by <strong>${capitalize(lu.user_name)}</strong> <span class="ago" data-at="${lu.updated_at}">${formatAgo(lu.updated_at)}</span>${safeComment}`;
      } else {
        lastUsedEl.innerHTML = `<span class="muted">No one has used this yet.</span>`;
      }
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

// ---- Monet status bar ------------------------------------------------------

function renderMonetStatusBar() {
  const useChoices = CHOICES.filter((c) => c.variant === "use");
  monetStatusBar.innerHTML = useChoices
    .map((choice) => {
      const holder = activeEntriesFor(choice.key)[0];
      const free = !holder;
      const lu = lastUsed[choice.monetKey];
      const subParts = [];
      if (!free) subParts.push(`In use by ${capitalize(holder.user_name)}`);
      if (lu) {
        subParts.push(
          `Last used by ${capitalize(lu.user_name)} · <span class="ago" data-at="${lu.updated_at}">${formatAgo(lu.updated_at)}</span>`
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

async function upsertEntry(choice, hours, comment) {
  const expiresAt = hours ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null;
  const { error } = await db.from("monet_entries").upsert(
    {
      user_name: currentUser,
      choice: choice.key,
      hours,
      comment: comment || null,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_name,choice" }
  );
  if (error) {
    console.error(error);
    if (error.message && error.message.includes("monet_already_in_use")) {
      showToast(`${choice.monetLabel || "This"} is already in use by someone else.`);
      await loadEntries(); // resync in case our local cache was stale
    } else {
      showToast("Could not save — please retry.");
    }
    return false;
  }
  return true;
}

async function deleteEntry(choice, comment) {
  const { error } = await db
    .from("monet_entries")
    .delete()
    .match({ user_name: currentUser, choice: choice.key });
  if (error) {
    console.error(error);
    showToast("Could not update — please retry.");
    return false;
  }
  // "Last used" only updates once the user is done (unchecked), not while still using it.
  if (choice.monetKey) await touchLastUsed(choice.monetKey, comment);
  return true;
}

async function touchLastUsed(monetKey, comment) {
  const { error } = await db.from("monet_last_used").upsert(
    {
      monet_key: monetKey,
      user_name: currentUser,
      comment: comment || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "monet_key" }
  );
  if (error) console.error(error);
}

// ---- Initial load + realtime ------------------------------------------

function refreshEverything() {
  refreshAllCards();
  renderNeedBanner();
  renderMonetStatusBar();
}

async function loadEntries() {
  const [{ data: entryData, error: entryErr }, { data: luData, error: luErr }] = await Promise.all([
    db.from("monet_entries").select("*"),
    db.from("monet_last_used").select("*"),
  ]);
  if (entryErr || luErr) {
    console.error(entryErr || luErr);
    showToast("Could not load data.");
    return;
  }
  entries = entryData || [];
  lastUsed = Object.fromEntries((luData || []).map((row) => [row.monet_key, row]));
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

function applyLastUsedChange(payload) {
  if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
    lastUsed[payload.new.monet_key] = payload.new;
  }
  refreshEverything();
}

db.channel("monet_entries_changes")
  .on("postgres_changes", { event: "*", schema: "public", table: "monet_entries" }, applyRealtimeChange)
  .subscribe();

db.channel("monet_last_used_changes")
  .on("postgres_changes", { event: "*", schema: "public", table: "monet_last_used" }, applyLastUsedChange)
  .subscribe();

// Full re-render every 5s (catches expirations, refreshes banner)
setInterval(refreshEverything, 5000);

// Per-second countdown text update on visible timers
setInterval(() => {
  document.querySelectorAll(".timer[data-expires]").forEach((el) => {
    el.textContent = formatRemaining(el.dataset.expires);
  });
  document.querySelectorAll(".ago[data-at]").forEach((el) => {
    el.textContent = formatAgo(el.dataset.at);
  });
}, 1000);

// ---- Boot -----------------------------------------------------------------

if (currentUser && !USERS.includes(currentUser)) currentUser = null;
renderBoard();
loadEntries();
