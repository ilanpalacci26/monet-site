const form = document.querySelector("#announce");
const message = document.querySelector("#message");
const send = form.querySelector("button");
const connection = document.querySelector("#connection");
const deliveryStatus = document.querySelector("#delivery-status");
const inbox = document.querySelector("#inbox");
const pageTitle = document.title;
let sending = false;
const announcementBanner = document.querySelector("#announcement-banner");
const CHAT_API = "/.netlify/functions/monet-chat";
const chatLog = document.querySelector("#chat-messages");
const olderMessages = document.querySelector("#older-messages");
const messagePageSize = 30;
let messageRows = [];
let lastAttempt;
let loadingOlder = false;

function updateSend() {
  send.disabled = sending || !currentUser || !message.value.trim();
  for (const row of chatLog.children) row.classList.toggle("own",row.dataset.user === currentUser);
  connection.textContent = currentUser ? "Sending as " + capitalize(currentUser) : "Choose your name to send";
}

function updateTitle() {
  document.title = inbox.childElementCount ? "(" + inbox.childElementCount + ") " + pageTitle : pageTitle;
}

function displayLatestMessage(row) {
  if (!row) return;
  const time = new Date(row.created_at).toLocaleString([], {
    day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"
  });
  document.querySelector("#announcement-author").textContent = capitalize(row.user_name) + " · " + time;
  document.querySelector("#announcement-text").textContent = row.message;
  announcementBanner.hidden = false;
}

function chatItem(row) {
  const item = document.createElement("article");
  item.className = "chat-message";
  if (row.id != null) item.dataset.id = row.id;
  item.dataset.user = row.user_name;
  item.classList.toggle("own",row.user_name === currentUser);
  const meta = document.createElement("header");
  const author = document.createElement("strong");
  author.textContent = capitalize(row.user_name);
  const time = document.createElement("time");
  time.dateTime = row.created_at;
  time.textContent = new Date(row.created_at).toLocaleString([],{
    day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"
  });
  meta.append(author,time);
  const content = document.createElement("p");
  content.textContent = row.message;
  item.append(meta,content);
  return item;
}

function addChatRows(rows, {prepend=false} = {}) {
  const existing = new Set(messageRows.map(row=>row.id));
  const newRows = rows.filter(row=>!existing.has(row.id)).sort((a,b)=>a.id-b.id);
  if (!newRows.length) return;
  const keepAtBottom = chatLog.scrollHeight-chatLog.scrollTop-chatLog.clientHeight < 55;
  const previousHeight = chatLog.scrollHeight;
  for (const row of newRows) {
    if (lastAttempt?.requestId && lastAttempt.requestId === row.request_id) chatLog.querySelector(".sending-message")?.remove();
    const item = chatItem(row);
    const next = Array.from(chatLog.children).find(node=>Number(node.dataset.id) > row.id);
    chatLog.insertBefore(item,next || null);
  }
  messageRows = messageRows.concat(newRows).sort((a,b)=>a.id-b.id);
  displayLatestMessage(messageRows.at(-1));
  if (prepend) chatLog.scrollTop += chatLog.scrollHeight-previousHeight;
  else if (keepAtBottom || newRows.some(row=>row.user_name === currentUser)) {
    chatLog.scrollTop = chatLog.scrollHeight;
  }
}

function latestMessageId() {
  return messageRows.at(-1)?.id;
}

function displayMessages(rows) {
  const empty = document.querySelector("#chat-empty");
  if (!messageRows.length) olderMessages.hidden = rows.length < messagePageSize;
  addChatRows(rows);
  empty.hidden = messageRows.length > 0 || sending;
  empty.textContent = "No messages yet.";
}

olderMessages.onclick = async () => {
  if (loadingOlder || !messageRows.length) return;
  loadingOlder = true;
  olderMessages.disabled = true;
  try {
    const {messages:data,error} = await boardRequest(new URLSearchParams({before:messageRows[0].id}));
    if (error) {
      showToast("Could not load older messages.");
      return;
    }
    addChatRows(data,{prepend:true});
    olderMessages.hidden = data.length < messagePageSize;
  } finally {
    loadingOlder = false;
    olderMessages.disabled = false;
  }
};

async function chatRequest(data) {
  const response = await fetch(CHAT_API,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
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

message.addEventListener("input", updateSend);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled) return;
  const content = message.value.trim();
  const user = currentUser;
  if (lastAttempt?.message !== content || lastAttempt?.user !== user) {
    lastAttempt = {action:"message",user,message:content,requestId:crypto.randomUUID()};
  }
  const attempt = lastAttempt;
  sending = true;
  deliveryStatus.textContent = "Sending…";
  const preview = chatItem({user_name:user,message:content,created_at:new Date().toISOString()});
  preview.classList.add("sending-message");
  const empty = document.querySelector("#chat-empty");
  empty.hidden = true;
  chatLog.append(preview);
  chatLog.scrollTop = chatLog.scrollHeight;
  message.value = "";
  updateSend();
  try {
    const {message:row} = await chatRequest({
      ...attempt, endpoint:browserPushSubscription?.endpoint
    });
    preview.remove();
    addChatRows([row]);
    lastAttempt = null;
    deliveryStatus.textContent = "";
  } catch (error) {
    preview.remove();
    if (messageRows.some(row=>row.request_id === attempt.requestId)) {
      deliveryStatus.textContent = "";
      lastAttempt = null;
    } else {
      if (!message.value) message.value = content;
      deliveryStatus.textContent = error.message === "rate_limited" ?
        "Too many messages. Wait a few seconds and retry." : "Could not confirm sending. Try again.";
    }
  } finally {
    empty.hidden = messageRows.length > 0;
    sending = false;
    updateSend();
  }
});
