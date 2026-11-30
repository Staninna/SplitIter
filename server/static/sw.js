// SplitIter service worker: shows Web Push notifications and opens the ledger on a tap.
"use strict";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {}
  e.waitUntil(
    self.registration.showNotification(data.title || "SplitIter", {
      body: data.body || "",
      tag: data.tag,
      renotify: true,
      icon: "/static/icon.svg",
      badge: "/static/icon.svg",
      // A repayment to confirm gets Received and Not received; each opens its dialog.
      actions: Array.isArray(data.actions) ? data.actions.map((a) => ({ action: a.action, title: a.title })) : [],
      data: { url: data.url || "/", actions: data.actions || [] },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const picked = (e.notification.data?.actions || []).find((a) => a.action === e.action);
  const url = new URL(picked?.url || e.notification.data?.url || "/", self.location.origin).href;
  e.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if (c.url.startsWith(self.location.origin)) {
          await c.focus();
          return c.navigate(url);
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
