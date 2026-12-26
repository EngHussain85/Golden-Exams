/* Golden Exams Service Worker v7
   - Cache-First (zero network wait) for hashed /assets/* files & fonts
   - Cache-First with background revalidation (SWR) for images & icons
   - Fast Network-First (3.5s timeout) with cache fallback for HTML pages & JSON exam banks
   - Supports CACHE_URLS message for per-subject "Download for Offline Use" */
var CACHE = 'golden-exams-v7';
var NET_TIMEOUT = 3500;

var OFFLINE_HTML = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>مفيش اتصال — Golden Exams</title><style>' +
  'html,body{margin:0;height:100%;background:#0b1020;color:#e8ecf8;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}' +
  'main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box}' +
  'h1{font-size:1.5rem;margin:0 0 10px}p{margin:0 0 22px;color:#9aa6c4;line-height:1.7}' +
  'button{font:inherit;font-weight:700;color:#0b1020;background:#e8c46a;border:0;border-radius:12px;padding:12px 28px;cursor:pointer}' +
  '</style></head><body><main><h1>مفيش اتصال بالإنترنت</h1>' +
  '<p>الصفحة دي مش محفوظة أوفلاين لسه. رجّع النت واضغط تحديث، أو استخدم زرار «تحميل المادة أوفلاين».</p>' +
  '<button onclick="location.reload()">تحديث</button></main></body></html>';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { if (k !== CACHE) return caches.delete(k); }));
    }).catch(function () {})
  );
});

self.addEventListener('message', function (e) {
  var data = e.data || {};
  if (data.type === 'CACHE_URLS' && Array.isArray(data.urls)) {
    var port = e.ports && e.ports[0];
    e.waitUntil(
      caches.open(CACHE).then(function (cache) {
        return Promise.all(data.urls.map(function (u) {
          return fetch(u).then(function (res) {
            if (res && res.ok) return cache.put(u, res);
          }).catch(function () {});
        }));
      }).then(function () {
        if (port) port.postMessage({ ok: true });
      }).catch(function () {
        if (port) port.postMessage({ ok: false });
      })
    );
  }
});

function isDocument(req, url) {
  if (req.mode === 'navigate') return true;
  var acc = req.headers.get('accept') || '';
  if (acc.indexOf('text/html') !== -1) return true;
  return url.pathname === '/' || /\.html$/.test(url.pathname) || /\.webmanifest$/.test(url.pathname);
}

function isImmutableAsset(url) {
  return url.pathname.indexOf('/assets/') === 0;
}

function isImage(url) {
  return /\.(webp|png|jpg|jpeg|svg|gif|ico)$/.test(url.pathname);
}

function putInCache(req, res) {
  if (!res || !res.ok) return Promise.resolve();
  return caches.open(CACHE).then(function (c) { return c.put(req, res); }).catch(function () {});
}

function timedFetch(req) {
  var init = { cache: 'no-cache' };
  if (!self.AbortController) return fetch(req, init);
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, NET_TIMEOUT);
  init.signal = ctrl.signal;
  return fetch(req, init).then(function (res) {
    clearTimeout(timer);
    return res;
  }, function (err) {
    clearTimeout(timer);
    throw err;
  });
}

function offlineDocument() {
  return new Response(OFFLINE_HTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function empty504() {
  return new Response('', { status: 504, statusText: 'offline' });
}

/* Pure Cache-First for content-hashed /assets/* */
function cacheFirstStrict(req, e) {
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok) e.waitUntil(putInCache(req, res.clone()));
        return res || empty504();
      }).catch(function () { return empty504(); });
    }).catch(function () { return empty504(); })
  );
}

/* Cache-First with background refresh (SWR) for images */
function staleWhileRevalidate(req, e) {
  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) putInCache(req, res.clone());
        return res;
      }).catch(function () { return null; });
      if (hit) {
        e.waitUntil(net);
        return hit;
      }
      return net.then(function (res) { return res || empty504(); });
    }).catch(function () { return empty504(); })
  );
}

/* Fast Network-First (3.5s) with cache fallback for HTML & JSON */
function networkFirst(req, e, doc) {
  var writes = null;
  var net = timedFetch(req).then(function (res) {
    if (res && res.ok) {
      writes = putInCache(req, res.clone());
      if (doc && new URL(req.url).pathname === '/') {
        writes = Promise.all([writes, putInCache(new Request(self.location.origin + '/'), res.clone())]);
      }
      return res;
    }
    return null;
  }).catch(function () { return null; });

  e.respondWith(net.then(function (res) {
    if (res) return res;
    return caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      var altPath = /\.html$/.test(new URL(req.url).pathname)
        ? new URL(req.url).pathname.replace(/\.html$/, '')
        : new URL(req.url).pathname + '.html';
      return caches.match(altPath, { ignoreSearch: true }).then(function (altHit) {
        if (altHit) return altHit;
        if (!doc) return empty504();
        return caches.match('/', { ignoreSearch: true }).then(function (root) {
          return root || offlineDocument();
        }).catch(function () { return offlineDocument(); });
      });
    }).catch(function () { return doc ? offlineDocument() : empty504(); });
  }));

  e.waitUntil(net.then(function () { return writes; }).catch(function () {}));
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  if (isImmutableAsset(url)) {
    cacheFirstStrict(req, e);
    return;
  }
  if (isImage(url)) {
    staleWhileRevalidate(req, e);
    return;
  }
  var doc = isDocument(req, url);
  networkFirst(req, e, doc);
});
