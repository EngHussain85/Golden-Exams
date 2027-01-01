/* Golden Exams — Live Alert Poller v2
   Ultra-lightweight, offline-safe real-time alert poller for /live-alert.json.
   - Deferred startup (requestIdleCallback) so page load is never slowed
   - Skips polling when offline or tab is hidden; 5s AbortController timeout; single in-flight lock
   - Silent exponential backoff on network failure (45s -> 90s -> 180s), zero console errors
   - Features: type (info|warning|urgent|success), position (bottom|top), dir (rtl|ltr|auto),
     timerSeconds, autoClose, actionText/actionUrl, startsAt/expiresAt, pages, sticky */
(function () {
  'use strict';

  var ENDPOINT = '/live-alert.json';
  var BASE_POLL_MS = 45000;
  var MAX_POLL_MS = 180000;
  var FETCH_TIMEOUT_MS = 5000;
  var DISMISS_PREFIX = 'gx-live-alert-closed-';

  var currentKey = null;
  var currentCard = null;
  var currentTimer = null;
  var pollHandle = null;
  var pollDelay = BASE_POLL_MS;
  var inFlight = false;

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function pageMatches(pages) {
    if (!Array.isArray(pages) || !pages.length) return true;
    var path = (window.location.pathname || '/').replace(/\.html$/, '').replace(/\/+$/, '') || '/';
    for (var i = 0; i < pages.length; i++) {
      var p = String(pages[i] || '').trim();
      if (!p || p === '*') return true;
      var norm = p.replace(/\.html$/, '').replace(/\/+$/, '') || '/';
      if (norm === path) return true;
    }
    return false;
  }

  function isNotStarted(startsAt) {
    if (!startsAt) return false;
    var ms = Date.parse(String(startsAt));
    return !isNaN(ms) && Date.now() < ms;
  }

  function isExpired(expiresAt) {
    if (!expiresAt) return false;
    var ms = Date.parse(String(expiresAt));
    return !isNaN(ms) && Date.now() >= ms;
  }

  function safeUrl(u) {
    var s = String(u || '').trim();
    if (!s) return '';
    if (s.indexOf('/') === 0 || /^https?:\/\//i.test(s)) return s;
    return '';
  }

  function detectDir(data) {
    var d = String(data.dir || '').toLowerCase();
    if (d === 'rtl' || d === 'ltr') return d;
    var sample = String(data.title || '') + ' ' + String(data.body || '');
    return /[\u0600-\u06FF]/.test(sample) ? 'rtl' : 'ltr';
  }

  function injectStyles() {
    if (document.getElementById('gxLiveAlertStyle')) return;
    var st = document.createElement('style');
    st.id = 'gxLiveAlertStyle';
    st.textContent =
      '.gx-la-wrap{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9960;' +
        'width:min(540px,calc(100vw - 24px));pointer-events:none;' +
        'font-family:"Cairo","Tajawal","Segoe UI",Tahoma,Arial,sans-serif}' +
      '.gx-la-wrap.is-top{bottom:auto;top:14px}' +
      '.gx-la-card{--la-accent:#38bdf8;--la-accent-2:#3b82f6;--la-border:rgba(56,189,248,.5);--la-title:#7dd3fc;' +
        'pointer-events:auto;position:relative;overflow:hidden;border-radius:16px;padding:14px 16px 15px;' +
        'background:linear-gradient(155deg,rgba(15,23,42,.97),rgba(10,18,34,.97));' +
        'border:1px solid var(--la-border);color:#f1f5f9;' +
        'box-shadow:0 24px 52px -18px rgba(2,6,23,.95),0 0 0 1px rgba(255,255,255,.05);' +
        '-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3);' +
        'transition:opacity .24s ease,transform .24s ease;animation:gxLaIn .26s ease-out both}' +
      '.gx-la-card.t-warning{--la-accent:#f59e0b;--la-accent-2:#fbbf24;--la-border:rgba(245,158,11,.55);--la-title:#fcd34d}' +
      '.gx-la-card.t-urgent{--la-accent:#ef4444;--la-accent-2:#f97316;--la-border:rgba(239,68,68,.6);--la-title:#fca5a5}' +
      '.gx-la-card.t-success{--la-accent:#10b981;--la-accent-2:#22c55e;--la-border:rgba(16,185,129,.55);--la-title:#6ee7b7}' +
      '.gx-la-card.is-closing{opacity:0;transform:translateY(12px) scale(.98)}' +
      '.gx-la-wrap.is-top .gx-la-card.is-closing{transform:translateY(-12px) scale(.98)}' +
      '@keyframes gxLaIn{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}' +
      '.gx-la-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;' +
        'padding-bottom:8px;border-bottom:1px solid rgba(148,163,184,.18)}' +
      '.gx-la-head.no-title{justify-content:flex-end;margin-bottom:4px;padding-bottom:0;border-bottom:none}' +
      '.gx-la-title{font-size:13px;font-weight:800;color:var(--la-title);display:inline-flex;align-items:center;gap:6px}' +
      '.gx-la-dot{width:8px;height:8px;border-radius:999px;background:var(--la-accent);' +
        'box-shadow:0 0 0 3px color-mix(in srgb,var(--la-accent) 25%,transparent);flex:0 0 auto}' +
      '.gx-la-close{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;padding:0 11px;' +
        'border-radius:999px;border:1px solid rgba(148,163,184,.32);background:rgba(30,41,59,.85);color:#cbd5e1;' +
        'font:700 12px/1 "Cairo","Tajawal","Segoe UI",sans-serif;cursor:not-allowed;white-space:nowrap;' +
        'appearance:none;-webkit-appearance:none;transition:background .16s,border-color .16s,color .16s}' +
      '.gx-la-close .gx-la-sec{font-weight:900;font-variant-numeric:tabular-nums;color:var(--la-title)}' +
      '.gx-la-close.is-ready{cursor:pointer;background:rgba(255,255,255,.08);border-color:var(--la-border);color:#f8fafc}' +
      '.gx-la-close.is-ready:hover{background:rgba(255,255,255,.16);border-color:var(--la-accent)}' +
      '.gx-la-body{font-size:14px;line-height:1.8;color:#e2e8f0;font-weight:600;white-space:pre-line;word-break:break-word}' +
      '.gx-la-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:9px;' +
        'padding-top:7px;border-top:1px dashed rgba(148,163,184,.22)}' +
      '.gx-la-foot.only-sig{justify-content:flex-end}' +
      '.gx-la-btn{display:inline-flex;align-items:center;gap:6px;padding:6px 13px;border-radius:999px;' +
        'background:var(--la-accent);color:#0b1020;font-size:12.5px;font-weight:800;text-decoration:none;' +
        'transition:filter .15s,transform .15s}' +
      '.gx-la-btn:hover{filter:brightness(1.08);transform:translateY(-1px)}' +
      '.gx-la-sig{font-family:"Aref Ruqaa","Amiri","Traditional Arabic","Segoe Print",cursive;font-size:16px;' +
        'font-weight:700;font-style:italic;line-height:1.3;color:#fde68a;transform:rotate(-2deg);display:inline-block}' +
      '.gx-la-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(148,163,184,.16);overflow:hidden}' +
      '.gx-la-bar i{display:block;height:100%;width:100%;transform-origin:right center;' +
        'background:linear-gradient(90deg,var(--la-accent),var(--la-accent-2))}' +
      '.gx-la-card[dir="ltr"] .gx-la-bar i{transform-origin:left center}' +
      '@keyframes gxLaBar{from{transform:scaleX(1)}to{transform:scaleX(0)}}' +
      'html.light-mode .gx-la-card{background:rgba(255,255,255,.97);color:#0f172a;' +
        'box-shadow:0 22px 48px -18px rgba(15,23,42,.32),0 0 0 1px rgba(15,23,42,.04)}' +
      'html.light-mode .gx-la-card{--la-title:#0369a1}' +
      'html.light-mode .gx-la-card.t-warning{--la-title:#b45309}' +
      'html.light-mode .gx-la-card.t-urgent{--la-title:#b91c1c}' +
      'html.light-mode .gx-la-card.t-success{--la-title:#047857}' +
      'html.light-mode .gx-la-head{border-bottom-color:#e2e8f0}' +
      'html.light-mode .gx-la-close{background:#f1f5f9;border-color:#cbd5e1;color:#475569}' +
      'html.light-mode .gx-la-close.is-ready{background:#f8fafc;border-color:var(--la-accent);color:#0f172a}' +
      'html.light-mode .gx-la-body{color:#334155}' +
      'html.light-mode .gx-la-foot{border-top-color:#e2e8f0}' +
      'html.light-mode .gx-la-sig{color:#b45309}' +
      'html.light-mode .gx-la-bar{background:#e2e8f0}' +
      '@media(max-width:600px){.gx-la-wrap{bottom:10px;width:calc(100vw - 20px)}.gx-la-wrap.is-top{top:10px}' +
        '.gx-la-card{border-radius:14px;padding:12px 13px 13px}.gx-la-body{font-size:13.5px}}' +
      '@media print{.gx-la-wrap{display:none!important}}';
    document.head.appendChild(st);
  }

  function removeCurrent() {
    if (currentTimer) { clearInterval(currentTimer); currentTimer = null; }
    if (currentCard) {
      var wrap = currentCard.parentNode;
      currentCard.remove();
      currentCard = null;
      if (wrap && !wrap.querySelector('.gx-la-card')) wrap.remove();
    }
    currentKey = null;
  }

  function showAlert(data) {
    var id = String(data.id || '').trim();
    if (!id) return;
    var sticky = !!data.sticky;
    if (!sticky && safeGet(DISMISS_PREFIX + id) === '1') return;

    var key = id + '|' + String(data.title || '') + '|' + String(data.body || '') + '|' +
      String(data.signature || '') + '|' + String(data.type || '') + '|' +
      String(data.actionUrl || '') + '|' + String(data.position || '');
    if (currentKey === key) return;

    removeCurrent();
    injectStyles();

    var dir = detectDir(data);
    var isTop = String(data.position || '').toLowerCase() === 'top';
    var wrap = document.getElementById('gxLiveAlertWrap');
    if (!wrap) {
      wrap = document.createElement('aside');
      wrap.id = 'gxLiveAlertWrap';
      wrap.setAttribute('role', 'status');
      wrap.setAttribute('aria-live', 'polite');
      document.body.appendChild(wrap);
    }
    wrap.className = 'gx-la-wrap' + (isTop ? ' is-top' : '');

    var type = String(data.type || 'info').toLowerCase();
    if (type !== 'warning' && type !== 'urgent' && type !== 'success') type = 'info';

    var card = document.createElement('section');
    card.className = 'gx-la-card t-' + type;
    card.setAttribute('dir', dir);
    card.setAttribute('lang', dir === 'rtl' ? 'ar' : 'en');

    var title = String(data.title || '').trim();
    var head = document.createElement('div');
    head.className = 'gx-la-head' + (title ? '' : ' no-title');

    if (title) {
      var t = document.createElement('span');
      t.className = 'gx-la-title';
      var dot = document.createElement('span');
      dot.className = 'gx-la-dot';
      dot.setAttribute('aria-hidden', 'true');
      var tx = document.createElement('span');
      tx.textContent = title;
      t.append(dot, tx);
      head.appendChild(t);
    }

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gx-la-close';
    head.appendChild(btn);

    var body = document.createElement('div');
    body.className = 'gx-la-body';
    body.textContent = String(data.body || '');

    card.append(head, body);

    var sig = String(data.signature || '').trim();
    var actUrl = safeUrl(data.actionUrl);
    var actText = String(data.actionText || '').trim();
    if (sig || (actUrl && actText)) {
      var foot = document.createElement('div');
      foot.className = 'gx-la-foot' + (!(actUrl && actText) ? ' only-sig' : '');
      if (actUrl && actText) {
        var link = document.createElement('a');
        link.className = 'gx-la-btn';
        link.href = actUrl;
        link.textContent = actText;
        if (/^https?:\/\//i.test(actUrl)) {
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        link.addEventListener('click', function () {
          if (!sticky) safeSet(DISMISS_PREFIX + id, '1');
        });
        foot.appendChild(link);
      }
      if (sig) {
        var sp = document.createElement('span');
        sp.className = 'gx-la-sig';
        sp.textContent = sig;
        foot.appendChild(sp);
      }
      card.appendChild(foot);
    }

    function dismissCard() {
      if (!sticky) safeSet(DISMISS_PREFIX + id, '1');
      if (currentTimer) { clearInterval(currentTimer); currentTimer = null; }
      card.classList.add('is-closing');
      setTimeout(function () { removeCurrent(); }, 260);
    }

    var secs = parseInt(data.timerSeconds, 10) || 0;
    var autoClose = !!data.autoClose;
    var isAr = dir === 'rtl';
    if (secs > 0) {
      btn.disabled = !autoClose;
      if (autoClose) btn.classList.add('is-ready');
      var lblWait = autoClose ? (isAr ? 'يُغلق بعد' : 'Closes in') : (isAr ? 'إغلاق بعد' : 'Close in');
      var lblUnit = isAr ? 'ث' : 's';
      btn.innerHTML = '<span>' + lblWait + '</span><b class="gx-la-sec">' + secs + '</b><span>' + lblUnit + '</span>';
      var bar = document.createElement('div');
      bar.className = 'gx-la-bar';
      var fill = document.createElement('i');
      fill.style.animation = 'gxLaBar ' + secs + 's linear forwards';
      bar.appendChild(fill);
      card.appendChild(bar);

      var left = secs;
      currentTimer = setInterval(function () {
        left--;
        if (left > 0) {
          var sEl = btn.querySelector('.gx-la-sec');
          if (sEl) sEl.textContent = String(left);
        } else if (autoClose) {
          dismissCard();
        } else {
          clearInterval(currentTimer);
          currentTimer = null;
          btn.disabled = false;
          btn.classList.add('is-ready');
          btn.innerHTML = '<span>' + (isAr ? 'إغلاق' : 'Close') + '</span><span aria-hidden="true">✕</span>';
          bar.style.display = 'none';
        }
      }, 1000);
    } else {
      btn.disabled = false;
      btn.classList.add('is-ready');
      btn.innerHTML = '<span>' + (isAr ? 'إغلاق' : 'Close') + '</span><span aria-hidden="true">✕</span>';
    }

    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      dismissCard();
    });

    wrap.appendChild(card);
    currentKey = key;
    currentCard = card;
  }

  function scheduleNext() {
    if (pollHandle) clearTimeout(pollHandle);
    pollHandle = setTimeout(poll, pollDelay);
  }

  function poll() {
    if (document.visibilityState === 'hidden') { scheduleNext(); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { scheduleNext(); return; }
    if (inFlight) return;
    inFlight = true;

    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var tId = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, FETCH_TIMEOUT_MS) : null;
    var opts = { cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;

    fetch(ENDPOINT + '?t=' + Date.now(), opts)
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (data) {
        pollDelay = BASE_POLL_MS;
        if (!data || !data.active || !data.id || !data.body ||
            isNotStarted(data.startsAt) || isExpired(data.expiresAt) || !pageMatches(data.pages)) {
          removeCurrent();
          return;
        }
        showAlert(data);
      })
      .catch(function () {
        pollDelay = Math.min(MAX_POLL_MS, pollDelay * 2);
      })
      .finally(function () {
        if (tId) clearTimeout(tId);
        inFlight = false;
        scheduleNext();
      });
  }

  function wakePoll() {
    if (document.visibilityState === 'visible' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      pollDelay = BASE_POLL_MS;
      poll();
    }
  }

  function init() {
    var start = function () { poll(); };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(start, { timeout: 1500 });
    } else {
      setTimeout(start, 600);
    }
    document.addEventListener('visibilitychange', wakePoll);
    window.addEventListener('online', wakePoll);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
