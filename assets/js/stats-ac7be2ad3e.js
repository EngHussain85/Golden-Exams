/* Golden Exams — Slim Platform-Matched Live Stats Widget (Dark & Light Mode) */
(function () {
  'use strict';

  var ENDPOINT = '/api/stats';
  var HEARTBEAT_MS = 180000;      // 3m when active (balanced accuracy + handles 250-300+ concurrent students!)
  var IDLE_HEARTBEAT_MS = 600000; // 10m when idle > 5m
  var IDLE_AFTER_MS = 300000;     // 5m without interaction
  var MIN_WAKE_GAP_MS = 120000;   // 2m cooldown on tab switch wake-up
  var VISIT_COOLDOWN_MS = 180000; // 3m anti-spam cooldown per device for new sessions
  var TIMEOUT_MS = 6000;
  var inFlight = false;
  var timerId = null;
  var lastPingAt = 0;
  var lastInteractionAt = Date.now();
  var pendingClicks = {};
  var pendingFlags = [];
  var pendingPerf = null;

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

  function detectOs() {
    try {
      var ua = navigator.userAgent || '';
      if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
      if (/Android/i.test(ua)) return 'Android';
      if (/Windows/i.test(ua)) return 'Windows';
      if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
      if (/Linux/i.test(ua)) return 'Linux';
    } catch (e) {}
    return 'Other';
  }

  function detectBrowser() {
    try {
      var ua = navigator.userAgent || '';
      if (window.TelegramWebviewProxy || /Telegram/i.test(ua)) return 'Telegram';
      if (/Edg\//i.test(ua)) return 'Edge';
      if (/SamsungBrowser/i.test(ua)) return 'Samsung';
      if (/Firefox|FxiOS/i.test(ua)) return 'Firefox';
      if (/OPR|Opera/i.test(ua)) return 'Opera';
      if (/Chrome|CriOS/i.test(ua)) return 'Chrome';
      if (/Safari/i.test(ua)) return 'Safari';
    } catch (e) {}
    return 'Other';
  }

  function detectScreenTier() {
    try {
      var w = Math.min(window.innerWidth || 0, (window.screen && window.screen.width) || 9999) || window.innerWidth || 0;
      if (w > 0 && w <= 380) return 'small_mobile';
      if (w > 0 && w <= 600) return 'mobile';
      if (w > 0 && w <= 1024) return 'tablet';
    } catch (e) {}
    return 'desktop';
  }

  function detectOfflineReady() {
    try {
      return !!(navigator.serviceWorker && navigator.serviceWorker.controller);
    } catch (e) { return false; }
  }

  function readLastOpened() {
    var out = { lastSubject: '', lastTest: '' };
    try {
      var raw = safeGet(localStorage, 'gx-progress-v1');
      if (raw) {
        var st = JSON.parse(raw);
        if (st && st.last) {
          var r = String(st.last.route || '').toLowerCase();
          out.lastSubject = r === 'math' ? 'math1' : r;
          out.lastTest = String(st.last.testTitle || '').slice(0, 120);
        }
      }
    } catch (e) {}
    return out;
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

  // Instant Answer Mode Live Batch Buffer
  var instantQueue = {};
  var instantSentSet = {};
  var instantTimer = null;

  function flushInstantQueue() {
    if (instantTimer) { clearTimeout(instantTimer); instantTimer = null; }
    var keys = Object.keys(instantQueue);
    if (!keys.length) return;
    for (var kIdx = 0; kIdx < keys.length; kIdx++) {
      var k = keys[kIdx];
      var bucket = instantQueue[k];
      delete instantQueue[k];
      if (!bucket || !bucket.items.length) continue;
      sendEvent({
        event: 'instant_batch',
        uid: getUid(),
        subject: bucket.subject,
        kid: bucket.kid,
        title: bucket.title,
        items: bucket.items
      });
    }
  }

  window.GX_STATS = {
    trackStart: function (kid, title) {
      if (IS_HOME || !kid) return;
      var k = 'gx-started-' + SUBJECT + '-' + kid;
      if (safeGet(sessionStorage, k) === '1') return;
      safeSet(sessionStorage, k, '1');
      sendEvent({ event: 'test_start', uid: getUid(), subject: SUBJECT, kid: String(kid), title: String(title || '') });
    },
    trackSubmit: function (info) {
      if (IS_HOME || !info || !info.kid) return;
      flushInstantQueue();
      sendEvent({
        event: 'test_submit',
        uid: getUid(),
        subject: SUBJECT,
        kid: String(info.kid),
        title: String(info.title || ''),
        correct: Number(info.correct) || 0,
        total: Number(info.total) || 0,
        durationSec: Number(info.durationSec) || 0,
        results: Array.isArray(info.results) ? info.results : []
      });
    },
    trackInstantAnswer: function (kid, title, qi, ok) {
      if (IS_HOME || !kid) return;
      var dedupKey = SUBJECT + ':' + kid + ':' + qi;
      if (instantSentSet[dedupKey]) return;
      instantSentSet[dedupKey] = 1;
      var bKey = SUBJECT + '::' + kid;
      if (!instantQueue[bKey]) instantQueue[bKey] = { subject: SUBJECT, kid: String(kid), title: String(title || ''), items: [] };
      instantQueue[bKey].items.push({ i: Number(qi), ok: !!ok });
      if (instantQueue[bKey].items.length >= 20) {
        flushInstantQueue();
      } else if (!instantTimer) {
        instantTimer = setTimeout(flushInstantQueue, 120000);
      }
    },
    trackFlag: function (kid, qi) {
      if (IS_HOME || !kid) return;
      if (pendingFlags.length < 30) pendingFlags.push({ kid: String(kid), qIdx: Number(qi) });
    },
    trackClick: function (feature) {
      if (!feature) return;
      var f = String(feature);
      pendingClicks[f] = (pendingClicks[f] || 0) + 1;
    }
  };

  function flushPendingClicksBeacon() {
    var hasClicks = Object.keys(pendingClicks).length > 0;
    var hasFlags = pendingFlags.length > 0;
    if (!hasClicks && !hasFlags) return;
    var batch = hasClicks ? pendingClicks : null;
    var flBatch = hasFlags ? pendingFlags.slice(0, 20) : null;
    pendingClicks = {};
    pendingFlags = [];
    sendEvent({ event: 'click_batch', subject: SUBJECT, clicks: batch, flags: flBatch });
  }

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
      if (t.closest('#retryWrongBtn')) { window.GX_STATS.trackClick('retry_wrong'); return; }
      if (t.closest('#filterWrongBtn')) { window.GX_STATS.trackClick('filter_wrong'); return; }
      if (t.closest('#mistakesBtn')) { window.GX_STATS.trackClick('mistakes_bank'); return; }
      if (t.closest('#mockBtn, #customExamBtn')) { window.GX_STATS.trackClick('mock_exam'); return; }
      if (t.closest('#reset')) { window.GX_STATS.trackClick('reset_test'); return; }
      if (t.closest('.nav-chip, #navChip')) { window.GX_STATS.trackClick('nav_chip'); return; }
      var fBtn = t.closest('.filter-btn[data-f]');
      if (fBtn) { window.GX_STATS.trackClick('filter_' + fBtn.getAttribute('data-f')); return; }
    }, { passive: true });
    var searchTracked = false;
    document.addEventListener('focusin', function (ev) {
      if (searchTracked) return;
      var t = ev.target;
      if (t && (t.id === 'qSearch' || (t.matches && t.matches('input[type="search"]')))) {
        searchTracked = true;
        window.GX_STATS.trackClick('search_q');
      }
    }, { passive: true });
  }

  // Historical localStorage Backfill (runs ONCE per device)
  function runBackfillOnce() {
    if (safeGet(localStorage, 'gx-backfill-v1') === '1') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    var PREFIXES = [
      { subj: 'behaviors', p: 'ob-chapters-v1-' },
      { subj: 'drawing', p: 'dr-bank-v1-' },
      { subj: 'electronics', p: 'el-dc-v1-' },
      { subj: 'english', p: 'eng-bank-v1-' },
      { subj: 'math1', p: 'math1-bank-v1-' },
      { subj: 'it', p: 'it-bank-v1-' },
      { subj: 'physics', p: 'phys-bank-v1-' }
    ];
    var subjectsMap = {};
    var testsMap = {};
    function ensureTest(subj, kid) {
      var key = subj + '::' + kid;
      if (!testsMap[key]) {
        testsMap[key] = { subject: subj, kid: kid, title: '', submitted: false, points: 0, total: 0, answeredCount: 0, wrongIndices: [], flaggedIndices: [] };
      }
      return testsMap[key];
    }

    var hadAnyData = false;
    try {
      var progRaw = safeGet(localStorage, 'gx-progress-v1');
      if (progRaw) {
        var prog = JSON.parse(progRaw);
        if (prog && prog.subjects && typeof prog.subjects === 'object') {
          var sKeys = Object.keys(prog.subjects);
          for (var i = 0; i < sKeys.length; i++) {
            var sk = sKeys[i] === 'math' ? 'math1' : sKeys[i];
            var rec = prog.subjects[sKeys[i]];
            if (!rec || typeof rec !== 'object') continue;
            subjectsMap[sk] = 1;
            hadAnyData = true;
            if (rec.bestScores && typeof rec.bestScores === 'object') {
              var bKeys = Object.keys(rec.bestScores);
              for (var j = 0; j < bKeys.length; j++) {
                var kid = bKeys[j];
                var sc = rec.bestScores[kid];
                if (!sc || typeof sc !== 'object') continue;
                var t = ensureTest(sk, kid);
                t.submitted = true;
                t.points = Math.max(t.points, Number(sc.points) || 0);
                t.total = Math.max(t.total, Number(sc.total) || 0);
              }
            }
          }
        }
      }
    } catch (e) {}

    try {
      for (var idx = 0; idx < localStorage.length; idx++) {
        var lsKey = localStorage.key(idx);
        if (!lsKey) continue;
        for (var pi = 0; pi < PREFIXES.length; pi++) {
          var pr = PREFIXES[pi];
          if (lsKey.indexOf(pr.p) !== 0) continue;
          var rest = lsKey.slice(pr.p.length);
          if (rest === 'mistakes-v1') {
            try {
              var mObj = JSON.parse(localStorage.getItem(lsKey) || '{}');
              if (mObj && typeof mObj === 'object') {
                var mkids = Object.keys(mObj);
                for (var mi = 0; mi < mkids.length; mi++) {
                  var mk = mkids[mi];
                  var qMap = mObj[mk];
                  if (!qMap || typeof qMap !== 'object') continue;
                  var wKeys = Object.keys(qMap);
                  if (wKeys.length) {
                    subjectsMap[pr.subj] = 1; hadAnyData = true;
                    var mt = ensureTest(pr.subj, mk);
                    for (var wi = 0; wi < wKeys.length; wi++) {
                      var qn = Number(wKeys[wi]);
                      if (isFinite(qn) && qn >= 0 && mt.wrongIndices.indexOf(qn) === -1) mt.wrongIndices.push(qn);
                    }
                  }
                }
              }
            } catch (e) {}
          } else if (rest.indexOf('submitted-') === 0) {
            if (localStorage.getItem(lsKey) === '1') {
              var skid = rest.slice('submitted-'.length);
              if (skid) {
                subjectsMap[pr.subj] = 1; hadAnyData = true;
                ensureTest(pr.subj, skid).submitted = true;
              }
            }
          } else if (rest.indexOf('answers-') === 0) {
            var akid = rest.slice('answers-'.length);
            if (akid) {
              try {
                var aObj = JSON.parse(localStorage.getItem(lsKey) || '{}');
                if (aObj && typeof aObj === 'object') {
                  var aKeys = Object.keys(aObj);
                  var solved = 0;
                  for (var ai = 0; ai < aKeys.length; ai++) {
                    var v = aObj[aKeys[ai]];
                    if (Array.isArray(v) ? v.length > 0 : (v !== undefined && v !== null)) solved++;
                  }
                  if (solved > 0) {
                    subjectsMap[pr.subj] = 1; hadAnyData = true;
                    var at = ensureTest(pr.subj, akid);
                    at.answeredCount = Math.max(at.answeredCount, solved);
                  }
                }
              } catch (e) {}
            }
          } else if (rest.indexOf('flags-') === 0) {
            var fkid = rest.slice('flags-'.length);
            if (fkid) {
              try {
                var fObj = JSON.parse(localStorage.getItem(lsKey) || '{}');
                if (fObj && typeof fObj === 'object') {
                  var fKeys = Object.keys(fObj);
                  if (fKeys.length) {
                    subjectsMap[pr.subj] = 1; hadAnyData = true;
                    var ft = ensureTest(pr.subj, fkid);
                    for (var fi = 0; fi < fKeys.length; fi++) {
                      var fq = Number(fKeys[fi]);
                      if (isFinite(fq) && fq >= 0 && ft.flaggedIndices.indexOf(fq) === -1) ft.flaggedIndices.push(fq);
                    }
                  }
                }
              } catch (e) {}
            }
          }
          break;
        }
      }
    } catch (e) {}

    if (!IS_HOME) subjectsMap[SUBJECT] = 1;
    var last = readLastOpened();
    var isHistorical = hadAnyData || safeGet(localStorage, 'gx-first-rel') === '1' || !!safeGet(localStorage, 'gx-first-visit');

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        event: 'backfill',
        uid: getUid(),
        subject: SUBJECT,
        device: detectDevice(),
        os: detectOs(),
        browser: detectBrowser(),
        screenTier: detectScreenTier(),
        theme: detectTheme(),
        answerMode: detectAnswerMode(),
        isPwa: detectPwa(),
        offlineReady: detectOfflineReady(),
        isHistorical: isHistorical,
        lastSubject: last.lastSubject || (IS_HOME ? '' : SUBJECT),
        lastTest: last.lastTest,
        subjectsVisited: Object.keys(subjectsMap),
        tests: Object.keys(testsMap).map(function (k) { return testsMap[k]; })
      })
    })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (res) {
        if (res && res.ok) safeSet(localStorage, 'gx-backfill-v1', '1');
      })
      .catch(function () {});
  }

  // Silent Client Error Radar
  function initErrorRadar() {
    var sent = {};
    var count = 0;
    function report(kind, msg, src) {
      if (count >= 5) return;
      var m = String(msg || '').trim().slice(0, 200);
      var s = String(src || '').trim().slice(0, 150);
      if (!m) return;
      var sig = kind + '|' + m + '|' + s;
      if (sent[sig]) return;
      sent[sig] = 1;
      count++;
      sendEvent({
        event: 'client_error',
        subject: SUBJECT,
        kind: kind,
        message: m,
        source: s,
        device: detectDevice(),
        browser: detectBrowser()
      });
    }
    window.addEventListener('error', function (ev) {
      if (!ev) return;
      var target = ev.target;
      if (target && target !== window && target.tagName) {
        var tag = String(target.tagName).toLowerCase();
        if (tag === 'img' || tag === 'script' || tag === 'link') {
          var url = target.src || target.href || '';
          if (url && url.indexOf('/api/') === -1) report('resource', 'Failed to load <' + tag + '>', url);
        }
        return;
      }
      if (ev.message) report('js', ev.message, (ev.filename || '') + (ev.lineno ? ':' + ev.lineno : ''));
    }, true);
    window.addEventListener('unhandledrejection', function (ev) {
      var reason = ev && ev.reason;
      var msg = reason ? (reason.message || String(reason)) : 'Unhandled promise rejection';
      if (msg && msg.indexOf('AbortError') === -1) report('promise', msg, location.pathname || '');
    });
  }

  // Real Page Speed Telemetry (piggybacked onto next ping — zero extra Function requests!)
  function initPerfTelemetry() {
    var pk = 'gx-perf-sent-' + SUBJECT;
    if (safeGet(sessionStorage, pk) === '1') return;
    function capturePerf() {
      try {
        if (safeGet(sessionStorage, pk) === '1') return;
        var nav = performance && performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        var loadMs = 0, domMs = 0;
        if (nav && nav.loadEventEnd > 0) {
          loadMs = Math.round(nav.loadEventEnd - nav.startTime);
          domMs = Math.round((nav.domContentLoadedEventEnd || nav.loadEventEnd) - nav.startTime);
        } else if (performance && performance.timing && performance.timing.loadEventEnd > 0) {
          loadMs = performance.timing.loadEventEnd - performance.timing.navigationStart;
          domMs = (performance.timing.domContentLoadedEventEnd || performance.timing.loadEventEnd) - performance.timing.navigationStart;
        }
        if (loadMs > 0 && loadMs < 60000) {
          safeSet(sessionStorage, pk, '1');
          pendingPerf = { loadMs: loadMs, domMs: domMs };
        }
      } catch (e) {}
    }
    if (document.readyState === 'complete') setTimeout(capturePerf, 300);
    else window.addEventListener('load', function () { setTimeout(capturePerf, 300); }, { once: true });
  }

  // Profile Enrichment Backfill v2 (first_visit_at + historical Exam vs Instant + timer usage — zero double-counting)
  function runBackfillV2Once() {
    if (safeGet(localStorage, 'gx-backfill-v2') === '1') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    var PREFIXES = ['ob-chapters-v1-', 'dr-bank-v1-', 'el-dc-v1-', 'eng-bank-v1-', 'math1-bank-v1-', 'it-bank-v1-', 'phys-bank-v1-'];
    var histInstantQs = 0, histExamQs = 0, timerUsedTests = 0, totalSolvedLocal = 0, totalSubmittedLocal = 0;

    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k) continue;
        for (var pi = 0; pi < PREFIXES.length; pi++) {
          var p = PREFIXES[pi];
          if (k.indexOf(p) !== 0) continue;
          var rest = k.slice(p.length);
          if (rest.indexOf('answers-') === 0) {
            var kid = rest.slice('answers-'.length);
            try {
              var aObj = JSON.parse(localStorage.getItem(k) || '{}');
              var rObj = {};
              try { rObj = JSON.parse(localStorage.getItem(p + 'revealed-' + kid) || '{}') || {}; } catch (e) {}
              if (aObj && typeof aObj === 'object') {
                var qKeys = Object.keys(aObj);
                for (var qi = 0; qi < qKeys.length; qi++) {
                  var qk = qKeys[qi], v = aObj[qk];
                  var solved = Array.isArray(v) ? v.length > 0 : (v !== undefined && v !== null);
                  if (!solved) continue;
                  totalSolvedLocal++;
                  if (rObj[qk]) histInstantQs++;
                  else histExamQs++;
                }
              }
            } catch (e) {}
          } else if (rest.indexOf('submitted-') === 0) {
            if (localStorage.getItem(k) === '1') totalSubmittedLocal++;
          } else if (rest.indexOf('remaining-') === 0) {
            if (localStorage.getItem(k) !== null) timerUsedTests++;
          }
          break;
        }
      }
    } catch (e) {}

    var fvRaw = safeGet(localStorage, 'gx-first-visit');
    var firstVisitAt = fvRaw === '1' ? 1 : (Number(fvRaw) > 1700000000000 ? Math.floor(Number(fvRaw)) : (safeGet(localStorage, 'gx-first-rel') === '1' ? 1 : Date.now()));

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        event: 'backfill_v2',
        uid: getUid(),
        firstVisitAt: firstVisitAt,
        histInstantQs: histInstantQs,
        histExamQs: histExamQs,
        timerUsedTests: timerUsedTests,
        totalSolvedLocal: totalSolvedLocal,
        totalSubmittedLocal: totalSubmittedLocal
      })
    })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (res) { if (res && res.ok) safeSet(localStorage, 'gx-backfill-v2', '1'); })
      .catch(function () {});
  }

  function ping(force) {
    if (document.visibilityState === 'hidden') { schedule(); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { schedule(); return; }
    if (inFlight) return;
    if (!force && lastPingAt && (Date.now() - lastPingAt) < MIN_WAKE_GAP_MS) { schedule(); return; }
    inFlight = true;
    lastPingAt = Date.now();

    var siteCooldownKey = 'gx-last-site-visit-ts';
    var subjCooldownKey = 'gx-last-subj-visit-ts-' + SUBJECT;
    var nowMs = Date.now();
    var lastSiteTs = Number(safeGet(localStorage, siteCooldownKey) || 0);
    var lastSubjTs = Number(safeGet(localStorage, subjCooldownKey) || 0);
    var isNewSiteVisit = safeGet(sessionStorage, 'gx-site-visited') !== '1' && (!lastSiteTs || (nowMs - lastSiteTs) >= VISIT_COOLDOWN_MS);
    var subjKey = 'gx-subj-visited-' + SUBJECT;
    var isNewSubjectVisit = !IS_HOME && safeGet(sessionStorage, subjKey) !== '1' && (!lastSubjTs || (nowMs - lastSubjTs) >= VISIT_COOLDOWN_MS);

    var clicksToSend = null;
    if (Object.keys(pendingClicks).length) {
      clicksToSend = pendingClicks;
      pendingClicks = {};
    }
    var flagsToSend = null;
    if (pendingFlags.length) {
      flagsToSend = pendingFlags.slice(0, 15);
      pendingFlags = pendingFlags.slice(15);
    }
    var perfToSend = pendingPerf;
    pendingPerf = null;

    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, TIMEOUT_MS) : null;

    var last = readLastOpened();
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
        os: detectOs(),
        browser: detectBrowser(),
        screenTier: detectScreenTier(),
        theme: detectTheme(),
        answerMode: detectAnswerMode(),
        isPwa: detectPwa(),
        offlineReady: detectOfflineReady(),
        lastSubject: last.lastSubject || (IS_HOME ? '' : SUBJECT),
        lastTest: last.lastTest,
        clicks: clicksToSend,
        flags: flagsToSend,
        perf: perfToSend
      })
    })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        if (isNewSiteVisit) {
          safeSet(sessionStorage, 'gx-site-visited', '1');
          safeSet(localStorage, siteCooldownKey, String(Date.now()));
        }
        if (isNewSubjectVisit) {
          safeSet(sessionStorage, subjKey, '1');
          safeSet(localStorage, subjCooldownKey, String(Date.now()));
        }
        applyStats(data);
        if (Array.isArray(data.alerts)) {
          window.__GX_LAST_ALERTS = { alerts: data.alerts, serverNow: data.serverNow || Date.now() };
          try { window.dispatchEvent(new CustomEvent('gx:alerts', { detail: window.__GX_LAST_ALERTS })); } catch (e) {}
        }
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
    var isIdle = (Date.now() - lastInteractionAt) > IDLE_AFTER_MS;
    timerId = setTimeout(function () { ping(false); }, isIdle ? IDLE_HEARTBEAT_MS : HEARTBEAT_MS);
  }

  function markActive() { lastInteractionAt = Date.now(); }

  function init() {
    ensureUI();
    bindClickTracking();
    initErrorRadar();
    initPerfTelemetry();
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('scroll', markActive, { passive: true });
    ping(true);
    setTimeout(runBackfillOnce, 450);
    setTimeout(runBackfillV2Once, 950);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') { flushInstantQueue(); flushPendingClicksBeacon(); }
      else if (document.visibilityState === 'visible') { markActive(); ping(false); }
    });
    window.addEventListener('pagehide', function () { flushInstantQueue(); flushPendingClicksBeacon(); });
    window.addEventListener('pageshow', function (ev) {
      if (ev && ev.persisted) ping(false);
    });
    window.addEventListener('online', function () { ping(false); runBackfillOnce(); runBackfillV2Once(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
