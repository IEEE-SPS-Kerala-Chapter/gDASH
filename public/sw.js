/* gdash service worker: shows push alerts and opens gdash when one is tapped.
 * It caches nothing, so the app is never served stale. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Only paths inside the staff dashboard may be opened from an alert.
function safePath(url) {
  return typeof url === "string" && /^\/dashboard(\/[A-Za-z0-9/_?=&.-]*)?$/.test(url) ? url : "/dashboard/ops/my-shift";
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "gdash alert" };
  }
  const title = String(data.title || "gdash alert").slice(0, 120);
  const urgent = data.kind === "help" || data.kind === "nap";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: String(data.body || "").slice(0, 500),
      icon: "/icons/gdash-192.png",
      badge: "/icons/gdash-192.png",
      tag: data.kind === "test" ? "gdash-test" : undefined,
      requireInteraction: urgent,
      data: { url: safePath(data.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.url);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) {
          w.navigate(target);
          return w.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
