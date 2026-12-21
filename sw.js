/* Golden Exams service worker.
   The page and the manifest always come from the network, never from the HTTP cache,
   so an installed app opens on the current build. The cache is only a fallback for offline.
   Static files (icons, images, exam json) are cache-first but revalidated in the background. */
var CACHE = 'golden-exams-v3';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { if (k !== CACHE) return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isDocument(req, url) {
  if (req.mode === 'navigate') return true;
  var acc = req.headers.get('accept') || '';
  if (acc.indexOf('text/html') !== -1) return true;
  return url.pathname === '/' || /\.html$/.test(url.pathname) || /\.webmanifest$/.test(url.pathname);
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  if (isDocument(req, url)) {
    e.respondWith(
      fetch(req, { cache: 'no-store' }).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('/');
        }).then(function (hit) {
          return hit || new Response('', { status: 503, statusText: 'offline' });
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req, { cache: 'no-cache' }).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
