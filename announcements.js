const form = document.querySelector("#announce");
const message = document.querySelector("#message");
const send = form.querySelector("button");
const connection = document.querySelector("#connection");
const deliveryStatus = document.querySelector("#delivery-status");
const inbox = document.querySelector("#inbox");
const pageTitle = document.title;
let connected = false;
let sending = false;
let latestSend;

function updateSend() {
  send.disabled = !connected || sending || !currentUser || !message.value.trim();
  connection.textContent = !connected ? "Disconnected" :
    !currentUser ? "Pick your name to send" : "Sending as " + capitalize(currentUser);
}

function updateTitle() {
  document.title = inbox.childElementCount ? "(" + inbox.childElementCount + ") " + pageTitle : pageTitle;
}

function receive({ payload }) {
  if (!USERS.includes(payload?.user) || typeof payload.text !== "string" ||
      !payload.text.trim() || payload.text.length > 280) return;

  popup(capitalize(payload.user), payload.text);
  if (typeof payload.id === "string" && payload.id.length === 36) {
    void announcements.send({
      type: "broadcast",
      event: "notice-received",
      payload: { id: payload.id }
    }).catch(() => {});
  }
}

function confirmDelivery({ payload }) {
  if (!latestSend || payload?.id !== latestSend.id) return;
  latestSend.delivered = true;
  deliveryStatus.textContent = "Displayed on another tab.";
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
  announcements = db.channel("monet-board-v2", {
    config: { broadcast: { ack: true, self: false }, presence: { enabled: true } }
  })
    .on("broadcast", {event:"notice"}, receive)
    .on("broadcast", {event:"notice-received"}, confirmDelivery)
    .on("presence", {event:"sync"}, renderPresence);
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
  const payload = { id: crypto.randomUUID(), user: currentUser, text: message.value.trim() };
  const delivery = { id: payload.id, delivered: false };
  latestSend = delivery;
  deliveryStatus.textContent = "Sending…";
  sending = true;
  updateSend();
  try {
    const result = await announcements.send({ type: "broadcast", event: "notice", payload });
    if (result !== "ok" && !delivery.delivered) throw new Error(result);
    if (message.value.trim() === payload.text) message.value = "";
    if (!delivery.delivered) {
      deliveryStatus.textContent = "Sent · waiting for another tab.";
      setTimeout(() => {
        if (latestSend === delivery && !delivery.delivered) {
          deliveryStatus.textContent = "Sent · no other tab has confirmed receipt.";
        }
      }, 5000);
    }
  } catch {
    if (!delivery.delivered) deliveryStatus.textContent = "Send unconfirmed. Check your connection.";
  } finally {
    sending = false;
    updateSend();
  }
});
