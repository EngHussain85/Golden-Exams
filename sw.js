/* Golden Exams service worker.
   The page and the manifest always come from the network, never from the HTTP cache,
   so an installed app opens on the current build. The cache is only a fallback for offline.
   Exam JSON and figure images are network-first too: a redeployed test file or a
   replaced figure shows on the very first load after a deploy.
   Icons and other static files are cache-first but revalidated in the background.
   Bump CACHE on every deploy: activating a new version drops the old cache. */
var CACHE = 'golden-exams-v4';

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

/* Exam data and figures: ask the network first, keep the copy as the offline fallback. */
function isLiveData(url) {
  return /\.json$/.test(url.pathname) || /\.(webp|png|jpg|jpeg|svg)$/.test(url.pathname);
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  if (isDocument(req, url) || isLiveData(url)) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' }).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          if (isDocument(req, url)) return caches.match('/');
          return new Response('', { status: 503, statusText: 'offline' });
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
