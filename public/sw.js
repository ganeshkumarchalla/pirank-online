/* Pi Rank Static Asset Service Worker — SWR cache for instant subpage loads (never caches /api/*) */
var CACHE_NAME = "pirank-static-v168";
var ASSET_RE = /\.(?:css|js|json|png|jpg|jpeg|svg|ico|webp|woff2?)(?:\?.*)?$/i;

self.addEventListener("install", function () { self.skipWaiting(); });

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf("/api/") === 0 || url.pathname === "/sw.js") return;
  if (!ASSET_RE.test(url.pathname)) return;
  e.respondWith(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.match(req).then(function (cached) {
        if (cached) {
          fetch(req).then(function (res) {
            if (res && res.status === 200 && res.type === "basic") {
              cache.put(req, res.clone()).catch(function () {});
            }
          }).catch(function () {});
          return cached;
        }
        return fetch(req).then(function (res) {
          if (res && res.status === 200 && res.type === "basic") {
            cache.put(req, res.clone()).catch(function () {});
          }
          return res;
        });
      });
    })
  );
});
