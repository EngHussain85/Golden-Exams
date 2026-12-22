/* Golden Exams service worker.
   Every branch always answers with a Response: a failed request must never come back as
   undefined, or the browser drops the asset and the page renders without its CSS.
   Pages, exam JSON, figures and CSS/JS come from the network first (8s timeout) with the
   cache as the offline fallback, so a redeploy shows on the first load.
   Icons and fonts are cache-first but revalidated in the background.
   No clients.claim(): a new version takes over on the next navigation, so the page never
   reloads itself under the user. Bump CACHE on every deploy. */
var CACHE = 'golden-exams-v6';
var NET_TIMEOUT = 8000;

var OFFLINE_HTML = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>مفيش اتصال</title><style>' +
  'html,body{margin:0;height:100%;background:#0b1020;color:#e8ecf8;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}' +
  'main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box}' +
  'h1{font-size:1.5rem;margin:0 0 10px}p{margin:0 0 22px;color:#9aa6c4;line-height:1.7}' +
  'button{font:inherit;font-weight:700;color:#0b1020;background:#e8c46a;border:0;border-radius:12px;padding:12px 28px;cursor:pointer}' +
  '</style></head><body><main><h1>مفيش اتصال بالإنترنت</h1>' +
  '<p>الصفحة محتاجة الشبكة عشان تفتح. رجّع النت واضغط تحديث.</p>' +
  '<button onclick="location.reload()">تحديث</button></main></body></html>';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { if (k !== CACHE) return caches.delete(k); }));
    }).catch(function () {})
  );
});

function isDocument(req, url) {
  if (req.mode === 'navigate') return true;
  var acc = req.headers.get('accept') || '';
  if (acc.indexOf('text/html') !== -1) return true;
  return url.pathname === '/' || /\.html$/.test(url.pathname) || /\.webmanifest$/.test(url.pathname);
}

/* Anything that changes when the site is redeployed: exam data, figures, styles, scripts. */
function isFresh(url) {
  return /\.json$/.test(url.pathname) ||
    /\.(webp|png|jpg|jpeg|svg|gif|ico|css|js|woff|woff2|ttf)$/.test(url.pathname);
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
  return new Response(OFFLINE_HTML, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

function empty504() {
  return new Response('', { status: 504, statusText: 'offline' });
}

/* Network first, cache second, a real Response last. Never resolves to undefined. */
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
    return caches.match(req).then(function (hit) {
      if (hit) return hit;
      if (!doc) return empty504();
      return caches.match('/').then(function (root) {
        return root || offlineDocument();
      }).catch(function () { return offlineDocument(); });
    }).catch(function () {
      return doc ? offlineDocument() : empty504();
    });
  }));

  e.waitUntil(net.then(function () { return writes; }).catch(function () {}));
}

/* Cache first with a background refresh. Always a Response, never undefined. */
function cacheFirst(req, e) {
  var writes = null;
  e.respondWith(caches.match(req).then(function (hit) {
    if (hit) {
      e.waitUntil(caches.open(CACHE).then(function (c) {
        return fetch(req).then(function (res) {
          if (res && res.ok) return c.put(req, res.clone());
        }).catch(function () {});
      }).catch(function () {}));
      return hit;
    }
    return timedFetch(req).then(function (res) {
      if (!res) return empty504();
      if (res.ok) {
        writes = putInCache(req, res.clone());
        e.waitUntil(writes.catch(function () {}));
      }
      return res;
    }).catch(function () { return empty504(); });
  }).catch(function () { return empty504(); }));
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  var doc = isDocument(req, url);
  if (doc || isFresh(url)) {
    networkFirst(req, e, doc);
    return;
  }
  cacheFirst(req, e);
});
