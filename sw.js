self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (!data || !["ilanp","ilanh","moshe"].includes(data.user) || typeof data.body !== "string") return;
  const name = data.user[0].toUpperCase() + data.user.slice(1);
  event.waitUntil(self.registration.showNotification("Planning équipe · "+name,{
    body:data.body, icon:"/icons/monet-192.png", tag:"monet-message-"+data.id
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL("/#discussion",self.location.origin).href;
    const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const board = windows.find(client => new URL(client.url).pathname === "/");
    if (board) {
      if (board.url !== url) await board.navigate(url);
      return board.focus();
    }
    return self.clients.openWindow(url);
  })());
});
