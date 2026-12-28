const pushToggle = document.querySelector("#push-toggle");
const pushStatus = document.querySelector("#push-status");
const installApp = document.querySelector("#install-app");
let pushRegistration;
let browserPushSubscription;
let applicationServerKey;
let installPrompt;

function pushNote(message) {
  pushStatus.textContent = message;
  pushStatus.hidden = !message;
}

function updatePushButton() {
  const blocked = Notification.permission === "denied";
  pushToggle.hidden = false;
  pushToggle.disabled = blocked;
  pushToggle.textContent = browserPushSubscription ? "Disable notifications" : "Enable notifications";
  if (blocked) pushNote("Notifications are blocked in your browser settings.");
}

const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
  installApp.hidden = false;
});
window.addEventListener("appinstalled", () => { installApp.hidden = true; });
installApp.onclick = async () => {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = null;
  await prompt.prompt();
  installApp.hidden = true;
};

async function setupNotifications() {
  if (isAppleMobile && !standalone) {
    pushNote("On iPhone or iPad, use Share → Add to Home Screen and open Planning from its icon to enable notifications.");
  }
  if (!("serviceWorker" in navigator)) return;
  await navigator.serviceWorker.register("/sw.js");
  if (isAppleMobile && !standalone) return;
  if (!("PushManager" in window) || !("Notification" in window)) {
    pushNote("This browser does not support push notifications for Monet.");
    return;
  }
  pushRegistration = await navigator.serviceWorker.ready;
  const response = await fetch(CHAT_API,{cache:"no-store"});
  if (!response.ok) throw new Error("Push unavailable");
  const {publicKey} = await response.json();
  if (!publicKey) throw new Error("Push unavailable");
  const bytes = atob(publicKey.replaceAll("-","+").replaceAll("_","/"));
  applicationServerKey = Uint8Array.from(bytes,c=>c.charCodeAt(0));
  browserPushSubscription = await pushRegistration.pushManager.getSubscription();
  if (browserPushSubscription && Notification.permission === "granted") {
    await chatRequest({action:"subscribe",subscription:browserPushSubscription.toJSON()});
  }
  updatePushButton();
}

pushToggle.onclick = async () => {
  pushToggle.disabled = true;
  try {
    if (browserPushSubscription) {
      const subscription = browserPushSubscription;
      await subscription.unsubscribe();
      browserPushSubscription = null;
      await chatRequest({action:"unsubscribe",endpoint:subscription.endpoint}).catch(()=>{});
      pushNote("Notifications disabled on this device.");
    } else {
      const subscription = await pushRegistration.pushManager.subscribe({
        userVisibleOnly:true,applicationServerKey
      });
      try {
        await chatRequest({action:"subscribe",subscription:subscription.toJSON()});
      } catch (error) {
        await subscription.unsubscribe().catch(()=>{});
        throw error;
      }
      browserPushSubscription = subscription;
      pushNote("Notifications enabled on this device.");
    }
  } catch {
    pushNote("Could not change notifications on this device. Try again.");
  } finally { updatePushButton(); }
};

setupNotifications().catch(() => pushNote("Notifications are temporarily unavailable."));
