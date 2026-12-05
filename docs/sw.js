// Próspero: só para o alerta do fechamento do dia (Web Push). Não guarda nada em cache.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Próspero", {
    body: d.body || "",
    tag: d.tag || "prumo",
    icon: "icone-192.png?v=3",
    badge: "icone-192.png?v=3",
    data: { url: d.url || "./" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  const tela = new URL(url).searchParams.get("tela");
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertas) {
      if (c.url.startsWith(self.registration.scope)) {
        if (tela) c.postMessage({ tela });
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
