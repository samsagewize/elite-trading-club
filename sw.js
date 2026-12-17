/* KILL SWITCH: a stale cached build kept showing a removed MODERN button.
   This worker clears every cache, unregisters itself, and reloads open
   pages once so no cached code can ever run again. No fetch handler. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.registration.unregister(); })
      .then(function () { return self.clients.matchAll({ type: "window" }); })
      .then(function (clients) {
        clients.forEach(function (c) {
          try { c.navigate(c.url); } catch (err) {}
        });
      })
  );
});
