/* Elite Trading Club service worker: fast repeat loads, offline shell.
   Pages: network-first (fresh prices/UI), static: cache-first, API: network only. */
var CACHE = "etc-v3";
var SHELL = ["/", "/inventory", "/profile", "/search",
  "/styles.css", "/elite.css",
  "/elite.js", "/inventory.js",
  "/img/ghost.png", "/img/icon-192.png", "/img/icon-512.png",
  "/site.webmanifest"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.allSettled(SHELL.map(function (u) { return c.add(u); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.indexOf("/api/") === 0) return; // live data, never cached
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then(function (r) {
      var copy = r.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return r;
    }).catch(function () {
      return caches.match(e.request).then(function (hit) {
        return hit || caches.match("/inventory");
      });
    }));
    return;
  }
  var isCode = /\.(js|css|html|webmanifest)$/.test(url.pathname) || url.pathname === "/sw.js";
  if (isCode) { // network-first: UI code must never go stale (Modern-button bug)
    e.respondWith(fetch(e.request, { cache: "no-cache" }).then(function (r) {
      if (r.ok) { var copy = r.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
      return r;
    }).catch(function () { return caches.match(e.request); }));
    return;
  }
  e.respondWith(caches.match(e.request).then(function (hit) {
    var net = fetch(e.request).then(function (r) {
      if (r.ok) { var copy = r.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
      return r;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
