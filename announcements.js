const form = document.querySelector("#announce");
const message = document.querySelector("#message");
const send = form.querySelector("button");
const connection = document.querySelector("#connection");
const deliveryStatus = document.querySelector("#delivery-status");
const inbox = document.querySelector("#inbox");
const pageTitle = document.title;
let connected = false;
let sending = false;
const announcementBanner = document.querySelector("#announcement-banner");
let latestPublishedAt = "";

function updateSend() {
  send.disabled = sending || !currentUser || !message.value.trim();
  connection.textContent = currentUser ? "Publishing as " + capitalize(currentUser) : "Sign in to publish";
}

function updateTitle() {
  document.title = inbox.childElementCount ? "(" + inbox.childElementCount + ") " + pageTitle : pageTitle;
}

function displayAnnouncement(row) {
  if (!row || row.published_at < latestPublishedAt) return;
  latestPublishedAt = row.published_at;
  const time = new Date(row.published_at).toLocaleString([], {
    day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"
  });
  document.querySelector("#announcement-author").textContent = capitalize(row.user_name) + " · " + time;
  document.querySelector("#announcement-text").textContent = row.message;
  announcementBanner.hidden = false;
}

async function loadAnnouncement() {
  const {data,error} = await db.from("monet_announcement").select("*").maybeSingle();
  if (!error) displayAnnouncement(data);
}

function popup(title, text, action) {
  const item = document.createElement("article");
  const header = document.createElement("strong");
  header.textContent = title + " · " +
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const body = document.createElement("p");
  body.textContent = text;
  const dismiss = document.createElement("button");
  dismiss.textContent = "Dismiss";
  dismiss.onclick = () => {
    item.remove();
    updateTitle();
  };
  item.append(header, body);
  if (action) item.append(action);
  item.append(dismiss);
  inbox.prepend(item);
  if (inbox.childElementCount > 20) inbox.lastElementChild.remove();
  updateTitle();
  return item;
}

let announcements;
function renderPresence() {
  const profiles = Object.values(announcements.presenceState()).flat();
  const online = USERS.filter(user => profiles.some(profile => profile.user === user));
  document.querySelector("#presence").textContent = "Online · " +
    (online.map(capitalize).join(", ") || "—");
}

function trackPresence() {
  if (connected && currentUser) announcements.track({user:currentUser});
}

function startChannels() {
  announcements = db.channel("monet-private-board", {
    config: { private: true, presence: { enabled: true } }
  })
    .on("presence", {event:"sync"}, renderPresence);
  loadAnnouncement();
  setInterval(loadAnnouncement,15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadAnnouncement(); });
  announcements.subscribe(status => {
    connected = status === "SUBSCRIBED";
    updateSend();
    if (connected) trackPresence();
    else document.querySelector("#presence").textContent = "Presence unavailable";
  });
}

message.addEventListener("input", updateSend);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled) return;
  const content = message.value.trim();
  sending = true;
  deliveryStatus.textContent = "Publishing…";
  updateSend();
  try {
    const {data,error} = await db.from("monet_announcement").upsert({
      id:true, user_name:currentUser, message:content
    }).select("*").single();
    if (error || !data) throw error || new Error("No announcement saved");
    displayAnnouncement(data);
    if (message.value.trim() === content) message.value = "";
    deliveryStatus.textContent = "Published at the top of the board.";
  } catch {
    deliveryStatus.textContent = "Could not publish. Check your connection and retry.";
  } finally {
    sending = false;
    updateSend();
  }
});
