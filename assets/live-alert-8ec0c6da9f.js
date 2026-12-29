/* Golden Exams — Live Alert Poller
   Polls /live-alert.json every 45s (while tab is visible) and on tab focus.
   Edit /live-alert.json on GitHub to push/update/hide alerts in real time with zero reload. */
(function () {
  'use strict';

  var ENDPOINT = '/live-alert.json';
  var POLL_MS = 45000;
  var DISMISS_PREFIX = 'gx-live-alert-closed-';

  var currentId = null;
  var currentCard = null;
  var currentTimer = null;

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

  function isExpired(expiresAt) {
    if (!expiresAt) return false;
    var ms = Date.parse(String(expiresAt));
    return !isNaN(ms) && Date.now() >= ms;
  }

  function injectStyles() {
    if (document.getElementById('gxLiveAlertStyle')) return;
    var st = document.createElement('style');
    st.id = 'gxLiveAlertStyle';
    st.textContent =
      '.gx-la-wrap{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9960;' +
        'width:min(540px,calc(100vw - 24px));pointer-events:none;' +
        'font-family:"Cairo","Tajawal","Segoe UI",Tahoma,Arial,sans-serif;direction:rtl;text-align:right}' +
      '.gx-la-card{pointer-events:auto;position:relative;overflow:hidden;border-radius:16px;padding:14px 16px 15px;' +
        'background:linear-gradient(155deg,rgba(15,23,42,.97),rgba(10,18,34,.97));' +
        'border:1px solid rgba(56,189,248,.5);color:#f1f5f9;' +
        'box-shadow:0 24px 52px -18px rgba(2,6,23,.95),0 0 0 1px rgba(255,255,255,.05);' +
        '-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3);' +
        'transition:opacity .24s ease,transform .24s ease;animation:gxLaIn .26s ease-out both}' +
      '.gx-la-card.is-closing{opacity:0;transform:translateY(12px) scale(.98)}' +
      '@keyframes gxLaIn{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}' +
      '.gx-la-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;' +
        'padding-bottom:8px;border-bottom:1px solid rgba(148,163,184,.18)}' +
      '.gx-la-head.no-title{justify-content:flex-end;margin-bottom:4px;padding-bottom:0;border-bottom:none}' +
      '.gx-la-title{font-size:13px;font-weight:800;color:#7dd3fc;display:inline-flex;align-items:center;gap:6px}' +
      '.gx-la-dot{width:8px;height:8px;border-radius:999px;background:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.22);flex:0 0 auto}' +
      '.gx-la-close{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;padding:0 11px;' +
        'border-radius:999px;border:1px solid rgba(148,163,184,.32);background:rgba(30,41,59,.85);color:#cbd5e1;' +
        'font:700 12px/1 "Cairo","Tajawal","Segoe UI",sans-serif;cursor:not-allowed;white-space:nowrap;' +
        'appearance:none;-webkit-appearance:none;transition:background .16s,border-color .16s,color .16s}' +
      '.gx-la-close .gx-la-sec{font-weight:900;font-variant-numeric:tabular-nums;color:#7dd3fc}' +
      '.gx-la-close.is-ready{cursor:pointer;background:rgba(56,189,248,.16);border-color:rgba(125,211,252,.55);color:#f8fafc}' +
      '.gx-la-close.is-ready:hover{background:rgba(56,189,248,.28);border-color:#38bdf8}' +
      '.gx-la-body{font-size:14px;line-height:1.8;color:#e2e8f0;font-weight:600;white-space:pre-line;word-break:break-word}' +
      '.gx-la-sig-wrap{display:flex;flex-direction:column;align-items:flex-end;margin-top:8px;padding-top:6px;' +
        'border-top:1px dashed rgba(148,163,184,.22)}' +
      '.gx-la-sig{font-family:"Aref Ruqaa","Amiri","Traditional Arabic","Segoe Print",cursive;font-size:16px;' +
        'font-weight:700;font-style:italic;line-height:1.3;color:#fde68a;transform:rotate(-2deg);display:inline-block}' +
      '.gx-la-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(148,163,184,.16);overflow:hidden}' +
      '.gx-la-bar i{display:block;height:100%;width:100%;transform-origin:right center;' +
        'background:linear-gradient(90deg,#22d3ee,#3b82f6)}' +
      '@keyframes gxLaBar{from{transform:scaleX(1)}to{transform:scaleX(0)}}' +
      'html.light-mode .gx-la-card{background:rgba(255,255,255,.97);color:#0f172a;border-color:rgba(2,132,199,.42);' +
        'box-shadow:0 22px 48px -18px rgba(15,23,42,.32),0 0 0 1px rgba(15,23,42,.04)}' +
      'html.light-mode .gx-la-head{border-bottom-color:#e2e8f0}' +
      'html.light-mode .gx-la-title{color:#0369a1}' +
      'html.light-mode .gx-la-close{background:#f1f5f9;border-color:#cbd5e1;color:#475569}' +
      'html.light-mode .gx-la-close .gx-la-sec{color:#0369a1}' +
      'html.light-mode .gx-la-close.is-ready{background:#e0f2fe;border-color:#0284c7;color:#0369a1}' +
      'html.light-mode .gx-la-body{color:#334155}' +
      'html.light-mode .gx-la-sig-wrap{border-top-color:#e2e8f0}' +
      'html.light-mode .gx-la-sig{color:#b45309}' +
      'html.light-mode .gx-la-bar{background:#e2e8f0}' +
      '@media(max-width:600px){.gx-la-wrap{bottom:10px;width:calc(100vw - 20px)}.gx-la-card{border-radius:14px;padding:12px 13px 13px}.gx-la-body{font-size:13.5px}}' +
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
    currentId = null;
  }

  function showAlert(data) {
    var id = String(data.id || '').trim();
    if (!id) return;
    if (currentId === id) return;
    if (safeGet(DISMISS_PREFIX + id) === '1') return;

    removeCurrent();
    injectStyles();

    var wrap = document.getElementById('gxLiveAlertWrap');
    if (!wrap) {
      wrap = document.createElement('aside');
      wrap.id = 'gxLiveAlertWrap';
      wrap.className = 'gx-la-wrap';
      wrap.setAttribute('dir', 'rtl');
      wrap.setAttribute('lang', 'ar');
      wrap.setAttribute('role', 'status');
      wrap.setAttribute('aria-live', 'polite');
      document.body.appendChild(wrap);
    }

    var card = document.createElement('section');
    card.className = 'gx-la-card';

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
    if (sig) {
      var sw = document.createElement('div');
      sw.className = 'gx-la-sig-wrap';
      var sp = document.createElement('span');
      sp.className = 'gx-la-sig';
      sp.textContent = sig;
      sw.appendChild(sp);
      card.appendChild(sw);
    }

    function dismissCard() {
      safeSet(DISMISS_PREFIX + id, '1');
      if (currentTimer) { clearInterval(currentTimer); currentTimer = null; }
      card.classList.add('is-closing');
      setTimeout(function () { removeCurrent(); }, 260);
    }

    var secs = parseInt(data.timerSeconds, 10) || 0;
    var autoClose = !!data.autoClose;
    if (secs > 0) {
      btn.disabled = !autoClose;
      if (autoClose) btn.classList.add('is-ready');
      btn.innerHTML = '<span>' + (autoClose ? 'يُغلق بعد' : 'إغلاق بعد') + '</span><b class="gx-la-sec">' + secs + '</b><span>ث</span>';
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
          btn.innerHTML = '<span>إغلاق</span><span aria-hidden="true">✕</span>';
          bar.style.display = 'none';
        }
      }, 1000);
    } else {
      btn.disabled = false;
      btn.classList.add('is-ready');
      btn.innerHTML = '<span>إغلاق</span><span aria-hidden="true">✕</span>';
    }

    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      dismissCard();
    });

    wrap.appendChild(card);
    currentId = id;
    currentCard = card;
  }

  function poll() {
    if (document.visibilityState === 'hidden') return;
    fetch(ENDPOINT + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.active || !data.id || !data.body || isExpired(data.expiresAt) || !pageMatches(data.pages)) {
          removeCurrent();
          return;
        }
        showAlert(data);
      })
      .catch(function () {});
  }

  function init() {
    poll();
    setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') poll();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
