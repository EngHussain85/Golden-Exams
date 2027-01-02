/* Golden Exams — Slim Platform-Matched Live Stats Widget (Dark & Light Mode) */
(function () {
  'use strict';

  var ENDPOINT = '/api/stats';
  var HEARTBEAT_MS = 30000;
  var TIMEOUT_MS = 6000;
  var inFlight = false;
  var timerId = null;

  var SUBJ_AR = {
    behaviors: 'الـ <bdi>OB</bdi>',
    electronics: 'الـ <bdi>Electronics</bdi>',
    english: 'الـ <bdi>English</bdi>',
    math1: 'الـ <bdi>Math 1</bdi>',
    drawing: 'الرسم باليد',
    it: 'الـ <bdi>IT</bdi>',
    physics: 'الـ <bdi>Physics 1</bdi>'
  };

  function subjLabel(key) {
    return SUBJ_AR[key] || 'هذه المادة';
  }

  function safeGet(s, k) { try { return s.getItem(k); } catch (e) { return null; } }
  function safeSet(s, k, v) { try { s.setItem(k, v); } catch (e) {} }

  function randId(prefix) {
    var r = '';
    try {
      var a = new Uint8Array(12);
      crypto.getRandomValues(a);
      for (var i = 0; i < a.length; i++) r += a[i].toString(16).padStart(2, '0');
    } catch (e) {
      r = Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
    return prefix + r;
  }

  function getUid() {
    var u = safeGet(localStorage, 'gx-uid');
    if (!u) { u = randId('u_'); safeSet(localStorage, 'gx-uid', u); }
    return u;
  }

  function getSid() {
    var s = safeGet(sessionStorage, 'gx-sid');
    if (!s) { s = randId('s_'); safeSet(sessionStorage, 'gx-sid', s); }
    return s;
  }

  function detectSubject() {
    if (window.GX_CONFIG && window.GX_CONFIG.route) {
      var r = String(window.GX_CONFIG.route).toLowerCase();
      return r === 'math' ? 'math1' : r;
    }
    var p = (location.pathname || '/').replace(/\.html$/, '').replace(/\/+$/, '').replace(/^\//, '').toLowerCase();
    if (!p || p === 'index') return 'home';
    return p === 'math' ? 'math1' : p;
  }

  var SUBJECT = detectSubject();
  var IS_HOME = SUBJECT === 'home';

  function fmtNum(n) {
    var v = Number(n) || 0;
    try { return v.toLocaleString('en-US'); } catch (e) { return String(v); }
  }

  var reducedMotion = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function animateVal(el, target) {
    if (!el) return;
    var to = Math.max(0, Math.round(Number(target) || 0));
    var prevAttr = el.getAttribute('data-gx-val');
    var from = prevAttr !== null ? Number(prevAttr) : 0;
    el.setAttribute('data-gx-val', String(to));
    if (reducedMotion || typeof requestAnimationFrame !== 'function' || (prevAttr !== null && from === to)) {
      el.textContent = fmtNum(to);
      return;
    }
    if (el._gxRaf) cancelAnimationFrame(el._gxRaf);
    var dur = prevAttr === null ? 620 : 420;
    var t0 = performance.now();
    function step(now) {
      var p = Math.min(1, (now - t0) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      var cur = Math.round(from + (to - from) * eased);
      el.textContent = fmtNum(cur);
      if (p < 1) el._gxRaf = requestAnimationFrame(step);
      else { el._gxRaf = 0; el.textContent = fmtNum(to); }
    }
    el._gxRaf = requestAnimationFrame(step);
  }

  function injectCss() {
    if (document.getElementById('gxStatsCss')) return;
    var st = document.createElement('style');
    st.id = 'gxStatsCss';
    st.textContent =
      '@keyframes gxPulseDot{0%,100%{opacity:1;transform:scale(1);box-shadow:0 0 0 0 rgba(52,211,153,.5)}50%{opacity:.82;transform:scale(1.1);box-shadow:0 0 0 4px rgba(52,211,153,0)}}' +
      '.gx-live-dot{display:inline-block;width:7px;height:7px;border-radius:999px;background:#34d399;flex:0 0 auto;animation:gxPulseDot 2.1s ease-in-out infinite}' +
      '.gx-home-stats{display:flex;align-items:center;justify-content:center;width:fit-content;max-width:100%;margin:14px auto 4px;padding:7px 18px;border-radius:999px;background:linear-gradient(135deg,rgba(15,23,42,.72),rgba(12,20,38,.78));border:1px solid rgba(232,196,106,.24);box-shadow:0 8px 24px -16px rgba(2,6,23,.9);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);direction:rtl;gap:14px;position:relative;z-index:2;flex-wrap:wrap}' +
      '.gx-hstat-seg{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;color:#cbd5e1;line-height:1.25;white-space:nowrap}' +
      '.gx-hstat-seg b{font-size:13.5px;font-weight:800;font-variant-numeric:tabular-nums}' +
      '.gx-hstat-seg.is-live b{color:#6ee7b7}' +
      '.gx-hstat-seg.is-visits b{color:#e8c46a}' +
      '.gx-hstat-div{width:1px;height:16px;background:rgba(148,163,184,.28);flex:0 0 auto}' +
      '.gx-card-stats{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;margin-top:6px;font-size:11px;font-weight:700;color:#94a3b8;direction:rtl;line-height:1.35}' +
      '.gx-card-stats .gx-cs-item{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}' +
      '.gx-card-stats .gx-cs-live{color:#a7f3d0}' +
      '.gx-card-stats .gx-cs-live .gx-live-dot{width:6px;height:6px}' +
      '.gx-card-stats b{font-weight:800;font-variant-numeric:tabular-nums;color:#cbd5e1}' +
      '.gx-card-stats .gx-cs-live b{color:#6ee7b7}' +
      '.hero-foot{display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap}' +
      '.hero-foot:not(:has(.gx-subj-corner)){justify-content:flex-end}' +
      '.gx-subj-corner{display:inline-flex;flex-direction:column;align-items:flex-start;gap:3px;padding:6px 12px;border-radius:10px;background:rgba(15,23,42,.56);border:1px solid rgba(232,196,106,.22);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);direction:rtl;text-align:right;font-size:11.5px;font-weight:700;color:#cbd5e1;line-height:1.38;width:fit-content}' +
      '.gx-sc-row{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}' +
      '.gx-sc-row .gx-live-dot{width:6px;height:6px}' +
      '.gx-sc-row b{font-weight:800;font-variant-numeric:tabular-nums}' +
      '.gx-sc-row.is-live b{color:#6ee7b7}' +
      '.gx-sc-row.is-sessions b{color:#e8c46a}' +
      'html.light-mode .gx-home-stats{background:rgba(255,255,255,.86);border-color:rgba(15,23,42,.13);box-shadow:0 8px 20px -16px rgba(15,23,42,.25)}' +
      'html.light-mode .gx-hstat-seg{color:#334155}' +
      'html.light-mode .gx-hstat-seg.is-live b{color:#059669}' +
      'html.light-mode .gx-hstat-seg.is-visits b{color:#b45309}' +
      'html.light-mode .gx-hstat-div{background:rgba(15,23,42,.16)}' +
      'html.light-mode .gx-card-stats{color:#64748b}' +
      'html.light-mode .gx-card-stats b{color:#334155}' +
      'html.light-mode .gx-card-stats .gx-cs-live,html.light-mode .gx-card-stats .gx-cs-live b{color:#059669}' +
      'html.light-mode .gx-subj-corner{background:rgba(255,255,255,.84);border-color:rgba(15,23,42,.14);color:#334155}' +
      'html.light-mode .gx-sc-row.is-live b{color:#059669}' +
      'html.light-mode .gx-sc-row.is-sessions b{color:#b45309}' +
      '@media(max-width:520px){.gx-home-stats{padding:6px 13px;gap:10px}.gx-hstat-seg{font-size:11.5px}.gx-hstat-seg b{font-size:12.5px}.gx-subj-corner{font-size:11px;padding:5px 9px}}';
    document.head.appendChild(st);
  }

  function ensureUI() {
    injectCss();
    if (IS_HOME) {
      if (document.getElementById('gxHomeStats')) return;
      var hero = document.querySelector('section.hero');
      if (!hero || !hero.parentNode) return;
      var bar = document.createElement('section');
      bar.id = 'gxHomeStats';
      bar.className = 'gx-home-stats';
      bar.setAttribute('aria-label', 'إحصائيات المنصة');
      bar.innerHTML =
        '<span class="gx-hstat-seg is-visits"><b id="gxTotalVisits">--</b><span>إجمالي مرات زيارة المنصة</span></span>';
      hero.parentNode.insertBefore(bar, hero.nextSibling);
    } else {
      if (document.getElementById('gxSubjStats')) return;
      var sHero = document.querySelector('header.hero');
      if (!sHero) return;
      var foot = sHero.querySelector('.hero-foot');
      var box = document.createElement('div');
      box.id = 'gxSubjStats';
      box.className = 'gx-subj-corner';
      box.setAttribute('aria-label', 'إحصائيات المادة');
      box.innerHTML =
        '<span class="gx-sc-row is-sessions"><span><b id="gxSubjSessions">--</b> جلسة مذاكرة</span></span>';
      if (foot) {
        foot.insertBefore(box, foot.firstChild);
      } else {
        sHero.appendChild(box);
      }
    }
  }

  function applyStats(data) {
    if (!data || typeof data !== 'object') return;
    ensureUI();
    if (IS_HOME) {
      var elVis = document.getElementById('gxTotalVisits');
      var visSubj = data.subjectVisits || {};
      var cards = document.querySelectorAll('.card.is-open[data-route]');
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        var rt = String(c.getAttribute('data-route') || '').toLowerCase();
        var key = rt === 'math' ? 'math1' : rt;
        var ses = Number(visSubj[key] || 0);
        var row = c.querySelector('.gx-card-stats');
        if (!row) {
          row = document.createElement('span');
          row.className = 'gx-card-stats';
          row.innerHTML = '<span class="gx-cs-item"><b>0</b> جلسة مذاكرة</span>';
          var nameEl = c.querySelector('.card-name');
          if (nameEl && nameEl.nextSibling) c.insertBefore(row, nameEl.nextSibling);
          else c.appendChild(row);
        }
        animateVal(row.querySelector('b'), ses);
      }
      animateVal(elVis, data.totalVisits);
    } else {
      var sSes = document.getElementById('gxSubjSessions');
      var sesNow = (data.subjectVisits && data.subjectVisits[SUBJECT] != null) ? data.subjectVisits[SUBJECT] : 0;
      animateVal(sSes, sesNow);
    }
  }

  function detectDevice() {
    try {
      var ua = navigator.userAgent || '';
      if (/Mobi|Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return 'mobile';
      if (window.innerWidth && window.innerWidth <= 820) return 'mobile';
    } catch (e) {}
    return 'desktop';
  }

  function detectTheme() {
    try {
      if (document.documentElement.classList.contains('light-mode')) return 'light';
      if (safeGet(localStorage, 'gx-theme') === 'light') return 'light';
    } catch (e) {}
    return 'dark';
  }

  function detectAnswerMode() {
    var m = safeGet(localStorage, 'gx-answer-mode');
    return m === 'instant' ? 'instant' : 'exam';
  }

  function detectPwa() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
      if (typeof navigator !== 'undefined' && navigator.standalone === true) return true;
    } catch (e) {}
    return false;
  }

  function sendEvent(payload) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        keepalive: true,
        body: JSON.stringify(payload)
      }).catch(function () {});
    } catch (e) {}
  }

  window.GX_STATS = {
    trackStart: function (kid, title) {
      if (IS_HOME || !kid) return;
      var k = 'gx-started-' + SUBJECT + '-' + kid;
      if (safeGet(sessionStorage, k) === '1') return;
      safeSet(sessionStorage, k, '1');
      sendEvent({ event: 'test_start', subject: SUBJECT, kid: String(kid), title: String(title || '') });
    },
    trackSubmit: function (info) {
      if (IS_HOME || !info || !info.kid) return;
      sendEvent({
        event: 'test_submit',
        subject: SUBJECT,
        kid: String(info.kid),
        title: String(info.title || ''),
        correct: Number(info.correct) || 0,
        total: Number(info.total) || 0,
        durationSec: Number(info.durationSec) || 0,
        results: Array.isArray(info.results) ? info.results : []
      });
    },
    trackClick: function (feature) {
      if (!feature) return;
      sendEvent({ event: 'click', subject: SUBJECT, feature: String(feature) });
    }
  };

  function bindClickTracking() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest('a[href*="drive.google.com"]')) { window.GX_STATS.trackClick('drive'); return; }
      if (t.closest('#vidBtn, #allVidBtn')) { window.GX_STATS.trackClick('videos'); return; }
      if (t.closest('#secVidBtn')) { window.GX_STATS.trackClick('sec_videos'); return; }
      if (t.closest('#startTimer')) { window.GX_STATS.trackClick('timer_start'); return; }
      var mBtn = t.closest('#modeSwitch button[data-m]');
      if (mBtn) { window.GX_STATS.trackClick('mode_' + mBtn.getAttribute('data-m')); return; }
      if (t.closest('#themeToggle, #homeThemeToggle')) { window.GX_STATS.trackClick('theme_toggle'); return; }
      if (t.closest('#guideBtn')) { window.GX_STATS.trackClick('guide'); return; }
      if (t.closest('.telegram-suggestion')) { window.GX_STATS.trackClick('telegram'); return; }
      if (t.closest('.hdr-split-github')) { window.GX_STATS.trackClick('github'); return; }
      if (t.closest('.hdr-split-linkedin')) { window.GX_STATS.trackClick('linkedin'); return; }
      if (t.closest('[data-offline-btn], .offline-btn, #offlineBtn, #homeOfflineAll')) { window.GX_STATS.trackClick('offline_download'); return; }
    }, { passive: true });
  }

  function ping() {
    if (document.visibilityState === 'hidden') { schedule(); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { schedule(); return; }
    if (inFlight) return;
    inFlight = true;

    var isNewSiteVisit = safeGet(sessionStorage, 'gx-site-visited') !== '1';
    var subjKey = 'gx-subj-visited-' + SUBJECT;
    var isNewSubjectVisit = !IS_HOME && safeGet(sessionStorage, subjKey) !== '1';

    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, TIMEOUT_MS) : null;

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined,
      body: JSON.stringify({
        event: 'ping',
        uid: getUid(),
        sid: getSid(),
        subject: SUBJECT,
        isNewSiteVisit: isNewSiteVisit,
        isNewSubjectVisit: isNewSubjectVisit,
        device: detectDevice(),
        theme: detectTheme(),
        answerMode: detectAnswerMode(),
        isPwa: detectPwa()
      })
    })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        if (isNewSiteVisit) safeSet(sessionStorage, 'gx-site-visited', '1');
        if (isNewSubjectVisit) safeSet(sessionStorage, subjKey, '1');
        applyStats(data);
      })
      .catch(function () {})
      .finally(function () {
        if (tid) clearTimeout(tid);
        inFlight = false;
        schedule();
      });
  }

  function schedule() {
    if (timerId) clearTimeout(timerId);
    timerId = setTimeout(ping, HEARTBEAT_MS);
  }

  function init() {
    ensureUI();
    bindClickTracking();
    ping();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') ping();
    });
    window.addEventListener('pageshow', function (ev) {
      if (ev && ev.persisted) ping();
    });
    window.addEventListener('online', ping);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
