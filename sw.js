/* Golden Exams service worker.
   Pages always come from the network, never from the HTTP cache, so an installed app
   opens on the current build. Exam JSON and figure images are network-first too: a
   redeployed test file or a replaced figure shows on the very first load after a deploy.
   Icons and other static files are cache-first but revalidated in the background.
   No clients.claim(): a new version takes over on the next navigation, so the page never
   reloads itself under the user. Bump CACHE on every deploy. */
var CACHE = 'golden-exams-v5';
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

/* Exam data and figures: ask the network first, keep the copy as the offline fallback. */
function isLiveData(url) {
  return /\.json$/.test(url.pathname) || /\.(webp|png|jpg|jpeg|svg)$/.test(url.pathname);
}

function putInCache(req, res) {
  return caches.open(CACHE).then(function (c) { return c.put(req, res); }).catch(function () {});
}

function timedFetch(req, init) {
  if (!self.AbortController) return fetch(req, init);
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, NET_TIMEOUT);
  var opts = {};
  for (var k in init) { if (Object.prototype.hasOwnProperty.call(init, k)) opts[k] = init[k]; }
  opts.signal = ctrl.signal;
  return fetch(req, opts).then(function (res) {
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

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  var doc = isDocument(req, url);

  if (doc || isLiveData(url)) {
    var writes = null;
    var net = timedFetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok) {
        writes = putInCache(req, res.clone());
        if (url.pathname === '/') {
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
        if (!doc) return new Response('', { status: 503, statusText: 'offline' });
        return caches.match('/').then(function (root) {
          return root || offlineDocument();
        });
      }).catch(function () {
        return doc ? offlineDocument() : new Response('', { status: 503, statusText: 'offline' });
      });
    }));

    e.waitUntil(net.then(function () { return writes; }).catch(function () {}));
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = timedFetch(req, { cache: 'no-cache' }).then(function (res) {
        if (res && res.ok) {
          var p = putInCache(req, res.clone());
          e.waitUntil(p);
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
