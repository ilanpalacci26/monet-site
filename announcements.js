const form = document.querySelector("#announce");
const message = document.querySelector("#message");
const send = form.querySelector("button");
const connection = document.querySelector("#connection");
const inbox = document.querySelector("#inbox");
const pageTitle = document.title;
let connected = false;
let sending = false;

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
function startChannels() {
  const online = new Set();
  function refreshPresence(user, present) {
    if (present) online.add(user);
    else online.delete(user);
    document.querySelector("#presence").textContent =
      "Online · " + (Array.from(online).sort().map(capitalize).join(", ") || "—");
  }
  for (const user of USERS) {
    const own = user === currentUser;
    const channel = db.channel("monet:" + user, {
      config: { private: true, broadcast: { ack: true, self: false } }
    });
    if (own) announcements = channel;
    channel.on("broadcast", {event:"notice"}, ({payload}) =>
      receive({payload:{user, text:payload?.text}}))
      .on("presence", {event:"sync"}, () =>
        refreshPresence(user, Object.keys(channel.presenceState()).length > 0))
      .subscribe(async status => {
        if (status !== "SUBSCRIBED") refreshPresence(user, false);
        if (!own) return;
        connected = status === "SUBSCRIBED";
        updateSend();
        if (connected) await channel.track({online:true});
      });
  }
}

message.addEventListener("input", updateSend);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled) return;
  const payload = { user: currentUser, text: message.value.trim() };
  sending = true;
  updateSend();
  try {
    const result = await announcements.send({ type: "broadcast", event: "notice", payload });
    if (result !== "ok") throw new Error(result);
    if (message.value.trim() === payload.text) message.value = "";
    showToast("Announcement sent.");
  } catch {
    showToast("Send unconfirmed. Check your connection.");
  } finally {
    sending = false;
    updateSend();
  }
});
