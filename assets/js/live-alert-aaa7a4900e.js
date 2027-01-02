/* Golden Exams — Live Alert Poller v2
   Ultra-lightweight, offline-safe real-time alert poller for /live-alert.json.
   - Deferred startup (requestIdleCallback) so page load is never slowed
   - Skips polling when offline or tab is hidden; 5s AbortController timeout; single in-flight lock
   - Silent exponential backoff on network failure (45s -> 90s -> 180s), zero console errors
   - Features: type (info|warning|urgent|success), position (bottom|top), dir (rtl|ltr|auto),
     timerSeconds, autoClose, actionText/actionUrl, startsAt/expiresAt, pages, sticky */
(function () {
  'use strict';

  var API_ENDPOINT = '/api/alert';
  var FALLBACK_ENDPOINT = '/live-alert.json';
  var BASE_POLL_MS = 180000;        // 3m fallback polling (when stats ping doesn't deliver alerts)
  var MERGED_FALLBACK_MS = 300000;  // 5m safety fallback (never fires while stats.js pings every 3m!)
  var MAX_POLL_MS = 600000;
  var FETCH_TIMEOUT_MS = 5000;
  var DISMISS_PREFIX = 'gx-live-alert-closed-';
  var SESSION_START_KEY = 'gx-la-sess-start-srv';

  function getSessionStartSrv(serverNow) {
    var nowVal = (typeof serverNow === 'number' && serverNow > 0) ? serverNow : Date.now();
    try {
      var prev = Number(sessionStorage.getItem(SESSION_START_KEY) || 0);
      if (prev > 0) return prev;
      sessionStorage.setItem(SESSION_START_KEY, String(nowVal));
      return nowVal;
    } catch (e) {
      return nowVal;
    }
  }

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

  var SUBJ_PREFIXES = {
    '/behaviors': 'ob-chapters-v1-',
    '/electronics': 'el-dc-v1-',
    '/english': 'eng-bank-v1-',
    '/math1': 'math1-bank-v1-',
    '/drawing': 'dr-bank-v1-',
    '/it': 'it-bank-v1-',
    '/physics': 'phys-bank-v1-'
  };

  function hasSolvedPrefix(prefix) {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || (prefix && k.indexOf(prefix) !== 0)) continue;
        if (k.indexOf('-submitted-') !== -1 && localStorage.getItem(k) === '1') return true;
        if (k.indexOf('-answers-') !== -1) {
          var o = JSON.parse(localStorage.getItem(k) || '{}');
          if (o && typeof o === 'object' && Object.keys(o).length > 0) return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function hasPriorActivity() {
    if (safeGet('gx-first-rel') === '1') return true;
    return hasSolvedPrefix('');
  }

  function conditionsMatch(item, serverNow) {
    if (item.onlineOnly === true || String(item.audience || '').toLowerCase() === 'online_now') {
      var cutoff = Number(item.onlineCutoff || 0);
      var sessStart = getSessionStartSrv(serverNow);
      if (cutoff > 0 && sessStart > cutoff + 5000) return false;
    }
    var aud = String(item.audience || 'all').toLowerCase();
    if (aud === 'returning' && !hasPriorActivity()) return false;
    if (aud === 'new' && hasPriorActivity()) return false;
    if (aud === 'solved_any' && !hasSolvedPrefix('')) return false;
    if (aud === 'not_solved' && hasSolvedPrefix('')) return false;
    if (aud === 'solved_subject') {
      var p = (window.location.pathname || '/').replace(/\.html$/, '').replace(/\/+$/, '') || '/';
      var pref = SUBJ_PREFIXES[p] || '';
      if (!pref || !hasSolvedPrefix(pref)) return false;
    }

    var dev = String(item.device || 'all').toLowerCase();
    if (dev === 'mobile' || dev === 'desktop') {
      var isMob = /Mobi|Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') || (window.innerWidth && window.innerWidth <= 820);
      if (dev === 'mobile' && !isMob) return false;
      if (dev === 'desktop' && isMob) return false;
    }

    var app = String(item.appMode || 'all').toLowerCase();
    if (app === 'pwa' || app === 'browser') {
      var isPwa = Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true);
      if (app === 'pwa' && !isPwa) return false;
      if (app === 'browser' && isPwa) return false;
    }

    var maxS = parseInt(item.maxShows, 10) || 0;
    if (maxS > 0) {
      var views = parseInt(safeGet('gx-live-alert-views-' + String(item.id || '').trim()), 10) || 0;
      if (views >= maxS) return false;
    }
    return true;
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

  function ensureAlertFonts() {
    if (document.getElementById('gxLaFontsLink')) return;
    var lk = document.createElement('link');
    lk.id = 'gxLaFontsLink';
    lk.rel = 'stylesheet';
    lk.href = 'https://fonts.googleapis.com/css2?family=Amiri:wght@700&family=Aref+Ruqaa:wght@700&family=Changa:wght@700&family=JetBrains+Mono:wght@700&family=Lateef:wght@700&family=Marhey:wght@700&family=Reem+Kufi:wght@700&display=swap';
    document.head.appendChild(lk);
  }

  function injectStyles() {
    ensureAlertFonts();
    if (document.getElementById('gxLiveAlertStyle')) return;
    var st = document.createElement('style');
    st.id = 'gxLiveAlertStyle';
    st.textContent =
      '.gx-la-wrap{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9960;' +
        'width:min(540px,calc(100vw - 24px));pointer-events:none;' +
        'font-family:"Cairo","Tajawal","Segoe UI",Tahoma,Arial,sans-serif}' +
      '.gx-la-wrap.is-top{bottom:auto;top:14px}' +
      '.gx-la-wrap.is-modal{inset:0;top:0;bottom:0;left:0;right:0;width:100vw;height:100vh;height:100dvh;transform:none;' +
        'display:flex;align-items:center;justify-content:center;padding:18px;pointer-events:auto;' +
        'background:rgba(2,6,23,.72);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);' +
        'animation:gxLaFade .22s ease-out both}' +
      '.gx-la-wrap.is-modal .gx-la-card{width:min(640px,calc(100vw - 28px));border-radius:20px;padding:24px 28px 22px;' +
        'background:radial-gradient(circle at 85% 0%,rgba(56,189,248,.16),transparent 48%),' +
        'radial-gradient(circle at 15% 100%,rgba(251,191,36,.13),transparent 50%),' +
        'linear-gradient(155deg,rgba(15,23,42,.98),rgba(8,15,30,.98));' +
        'border:1px solid rgba(251,191,36,.48);' +
        'box-shadow:0 32px 72px -16px rgba(0,0,0,.88),0 0 0 1px rgba(56,189,248,.18),0 0 42px -12px rgba(251,191,36,.28);' +
        'animation:gxLaPop .28s cubic-bezier(.22,1,.36,1) both}' +
      '.gx-la-wrap.is-modal .gx-la-title{font-size:17px;letter-spacing:-.01em;color:#fbbf24}' +
      '.gx-la-wrap.is-modal .gx-la-dot{width:10px;height:10px;background:#fbbf24;' +
        'box-shadow:0 0 0 4px rgba(251,191,36,.22),0 0 14px rgba(251,191,36,.6)}' +
      '.gx-la-wrap.is-modal .gx-la-head{margin-bottom:14px;padding-bottom:12px;border-bottom-color:rgba(251,191,36,.22)}' +
      '.gx-la-wrap.is-modal .gx-la-body{font-size:15.5px;line-height:1.95;color:#f1f5f9;text-align:center;padding:4px 4px 8px}' +
      '.gx-la-wrap.is-modal .gx-la-foot{margin-top:14px;padding-top:12px;border-top-color:rgba(148,163,184,.22)}' +
      '.gx-la-wrap.is-modal .gx-la-sig{font-size:18px;color:#fde68a;margin-inline-start:auto}' +
      '.gx-la-wrap.is-modal.is-closing{animation:gxLaFadeOut .22s ease-in forwards}' +
      '.gx-la-wrap.is-modal .gx-la-card.is-closing{transform:scale(.96) translateY(8px);opacity:0}' +
      '@keyframes gxLaFade{from{opacity:0}to{opacity:1}}' +
      '@keyframes gxLaFadeOut{from{opacity:1}to{opacity:0}}' +
      '@keyframes gxLaPop{from{opacity:0;transform:scale(.93) translateY(14px)}to{opacity:1;transform:scale(1) translateY(0)}}' +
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
      '.gx-la-card.th-aurora{background:radial-gradient(circle at 85% 0%,rgba(56,189,248,.28),transparent 52%),radial-gradient(circle at 15% 100%,rgba(167,139,250,.28),transparent 52%),linear-gradient(150deg,#081226,#131032)!important;border-color:rgba(125,211,252,.55)!important}' +
      '.gx-la-card.th-emerald{background:radial-gradient(circle at 80% 0%,rgba(16,185,129,.26),transparent 50%),linear-gradient(155deg,#041d18,#082a23)!important;border-color:rgba(52,211,153,.55)!important}' +
      '.gx-la-card.th-crimson{background:radial-gradient(circle at 85% 0%,rgba(244,63,94,.28),transparent 50%),linear-gradient(155deg,#240812,#14060d)!important;border-color:rgba(251,113,133,.6)!important}' +
      '.gx-la-card.th-midnight{background:linear-gradient(155deg,#050608,#11131a)!important;border-color:rgba(240,204,114,.62)!important}' +
      '.gx-la-card.th-royal{background:radial-gradient(circle at 80% 0%,rgba(168,85,247,.28),transparent 52%),linear-gradient(155deg,#180c30,#0c071b)!important;border-color:rgba(192,132,252,.55)!important}' +
      '.gx-la-card.th-sunset{background:radial-gradient(circle at 85% 0%,rgba(251,146,60,.28),transparent 52%),linear-gradient(155deg,#271207,#160a0e)!important;border-color:rgba(251,191,36,.6)!important}' +
      '.gx-la-card.th-frost{background:linear-gradient(155deg,#ffffff,#f1f5f9)!important;color:#0f172a!important;border-color:rgba(217,119,6,.5)!important}' +
      '.gx-la-card.th-frost .gx-la-body{color:#0f172a!important}.gx-la-card.th-frost .gx-la-title{color:#b45309!important}.gx-la-card.th-frost .gx-la-sig{color:#b45309!important}' +
      '.gx-la-card.sh-pill{border-radius:30px!important}' +
      '.gx-la-card.sh-sharp{border-radius:4px!important}' +
      '.gx-la-card.sh-double{border-width:4px!important;border-style:double!important;border-color:rgba(240,204,114,.75)!important}' +
      '.gx-la-card.sh-neon{border-color:#38bdf8!important;box-shadow:0 0 0 1px rgba(56,189,248,.6),0 0 28px rgba(56,189,248,.45),0 28px 60px -16px rgba(0,0,0,.9)!important}' +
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
      '.gx-la-img-wrap{margin:4px 0 10px;border-radius:14px;overflow:hidden;border:1px solid rgba(148,163,184,.24);background:rgba(2,6,23,.4);text-align:center}' +
      '.gx-la-img{display:block;width:100%;max-height:360px;object-fit:contain;margin:0 auto}' +
      '.gx-la-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:9px;' +
        'padding-top:7px;border-top:1px dashed rgba(148,163,184,.22)}' +
      '.gx-la-foot.only-sig{justify-content:flex-end}' +
      '.gx-la-btn{display:inline-flex;align-items:center;gap:6px;padding:6px 13px;border-radius:999px;' +
        'background:var(--la-accent);color:#0b1020;font-size:12.5px;font-weight:800;text-decoration:none;' +
        'transition:filter .15s,transform .15s}' +
      '.gx-la-btn:hover{filter:brightness(1.08);transform:translateY(-1px)}' +
      '.gx-la-sig-box{display:inline-flex;flex-direction:column;align-items:flex-end;gap:3px;margin-inline-start:auto}' +
      '.gx-la-f-cairo{font-family:"Cairo","Tajawal",sans-serif!important}' +
      '.gx-la-f-amiri{font-family:"Amiri","Traditional Arabic",Georgia,serif!important;font-size:1.12em!important}' +
      '.gx-la-f-ruqaa{font-family:"Aref Ruqaa","Traditional Arabic",cursive!important;font-size:1.12em!important}' +
      '.gx-la-f-reem{font-family:"Reem Kufi","Cairo",sans-serif!important;letter-spacing:.01em}' +
      '.gx-la-f-marhey{font-family:"Marhey","Cairo",cursive!important}' +
      '.gx-la-f-changa{font-family:"Changa","Cairo",sans-serif!important;font-weight:700!important}' +
      '.gx-la-f-lateef{font-family:"Lateef","Amiri",serif!important;font-size:1.3em!important;line-height:1.5!important}' +
      '.gx-la-f-mono{font-family:"JetBrains Mono",ui-monospace,Consolas,monospace!important;font-size:.92em!important;letter-spacing:.02em}' +
      '.gx-la-sig{font-size:17.5px;font-weight:700;line-height:1.45;color:#fde68a;display:inline-flex;align-items:center;gap:6px;position:relative;padding:3px 6px 6px}' +
      '.gx-la-sig.u-gold::after{content:"";position:absolute;left:2px;right:2px;bottom:0;height:2.5px;border-radius:999px;background:linear-gradient(90deg,transparent,#fbbf24,#fde68a,transparent)}' +
      '.gx-la-sig.u-cyan{box-shadow:inset 0 -2.5px 0 0 #38bdf8}' +
      '.gx-la-sig.u-double{border-bottom:3px double #fbbf24}' +
      '.gx-la-sig.u-dashed{border-bottom:2px dashed #f59e0b}' +
      '.gx-la-sig.u-wave{text-decoration:underline wavy #fbbf24;text-underline-offset:6px}' +
      '.gx-la-sig.d-glow{filter:drop-shadow(0 0 8px rgba(251,191,36,.8)) drop-shadow(0 0 16px rgba(56,189,248,.45))}' +
      '.gx-la-sig.d-grad .gx-la-sig-txt{background:linear-gradient(135deg,#fde68a,#38bdf8,#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent}' +
      '.gx-la-sig.d-badge,.gx-la-sig.u-badge{padding:5px 14px 7px;border-radius:999px;border:1px solid rgba(251,191,36,.6)}' +
      '.gx-la-sig.d-glass{padding:5px 14px 7px;border-radius:12px;background:rgba(255,255,255,.11);backdrop-filter:blur(6px)}' +
      '.gx-la-sig.d-crown{padding:5px 14px 7px;outline:1.5px solid #fbbf24;outline-offset:3px;border-radius:10px}' +
      '.gx-la-sig.d-tilt{transform:rotate(-3deg)}' +
      '.gx-la-sig.d-wings::before{content:"✦";color:#fbbf24;font-size:.85em}' +
      '.gx-la-sig-sub{font-size:11.5px;font-weight:700;color:#94a3b8;font-style:normal;font-family:"Cairo",sans-serif}' +
      '.gx-apple-em{display:inline-block;width:1.18em;height:1.18em;vertical-align:-0.2em;object-fit:contain;margin:0 1px;-webkit-text-fill-color:initial}' +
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
      'html.light-mode .gx-la-wrap.is-modal{background:rgba(15,23,42,.52)}' +
      'html.light-mode .gx-la-wrap.is-modal .gx-la-card{' +
        'background:radial-gradient(circle at 85% 0%,rgba(14,165,233,.12),transparent 48%),' +
        'radial-gradient(circle at 15% 100%,rgba(245,158,11,.10),transparent 50%),' +
        'linear-gradient(155deg,#ffffff,#f8fbff);' +
        'border-color:rgba(217,119,6,.45);' +
        'box-shadow:0 28px 64px -16px rgba(15,23,42,.38),0 0 0 1px rgba(2,132,199,.12)}' +
      'html.light-mode .gx-la-wrap.is-modal .gx-la-title{color:#b45309}' +
      'html.light-mode .gx-la-wrap.is-modal .gx-la-dot{background:#d97706;box-shadow:0 0 0 4px rgba(217,119,6,.18)}' +
      'html.light-mode .gx-la-wrap.is-modal .gx-la-body{color:#0f172a}' +
      'html.light-mode .gx-la-wrap.is-modal .gx-la-sig{color:#b45309}' +
      '@media(max-width:600px){.gx-la-wrap{bottom:10px;width:calc(100vw - 20px)}.gx-la-wrap.is-top{top:10px}' +
        '.gx-la-card{border-radius:14px;padding:12px 13px 13px}.gx-la-body{font-size:13.5px}}' +
      '@media print{.gx-la-wrap{display:none!important}}';
    document.head.appendChild(st);
  }

  var currentEsc = null;
  var prevOverflow = null;

  function removeCurrent() {
    if (currentTimer) { clearInterval(currentTimer); currentTimer = null; }
    if (currentEsc) { document.removeEventListener('keydown', currentEsc); currentEsc = null; }
    if (prevOverflow !== null) {
      document.documentElement.style.overflow = prevOverflow;
      prevOverflow = null;
    }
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

    var key = id + '|' + String(data.title || '') + '|' + String(data.titleFont || '') + '|' +
      String(data.body || '') + '|' + String(data.bodyFont || '') + '|' +
      String(data.signature || '') + '|' + String(data.sigSub || '') + '|' + String(data.sigIcon || '') + '|' +
      String(data.sigFont || '') + '|' + String(data.sigUnderline || '') + '|' +
      (Array.isArray(data.sigDecor) ? data.sigDecor.join(',') : '') + '|' +
      String(data.cardTheme || '') + '|' + String(data.cardShape || '') + '|' + String(data.type || '') + '|' +
      String(data.actionUrl || '') + '|' + String(data.position || '') + '|' +
      String(data.hideClose || '') + '|' + String((data.image || '').length);
    if (currentKey === key) return;

    removeCurrent();
    injectStyles();

    var dir = detectDir(data);
    var pos = String(data.position || '').toLowerCase();
    var isTop = pos === 'top';
    var isModal = pos === 'modal' || !!data.backdrop;
    var wrap = document.getElementById('gxLiveAlertWrap');
    if (!wrap) {
      wrap = document.createElement('aside');
      wrap.id = 'gxLiveAlertWrap';
      document.body.appendChild(wrap);
    }
    wrap.setAttribute('role', isModal ? 'dialog' : 'status');
    wrap.setAttribute('aria-live', isModal ? 'assertive' : 'polite');
    if (isModal) wrap.setAttribute('aria-modal', 'true');
    else wrap.removeAttribute('aria-modal');
    wrap.className = 'gx-la-wrap' + (isModal ? ' is-modal' : (isTop ? ' is-top' : ''));

    var type = String(data.type || 'info').toLowerCase();
    if (type !== 'warning' && type !== 'urgent' && type !== 'success') type = 'info';

    var card = document.createElement('section');
    var cTheme = String(data.cardTheme || 'default').toLowerCase();
    var cShape = String(data.cardShape || 'rounded').toLowerCase();
    card.className = 'gx-la-card t-' + type + (cTheme && cTheme !== 'default' ? (' th-' + cTheme) : '') + (cShape && cShape !== 'rounded' ? (' sh-' + cShape) : '');
    card.setAttribute('dir', dir);
    card.setAttribute('lang', dir === 'rtl' ? 'ar' : 'en');

    var title = String(data.title || '').trim();
    var head = document.createElement('div');
    head.className = 'gx-la-head' + (title ? '' : ' no-title');

    if (title) {
      var t = document.createElement('span');
      var tf = String(data.titleFont || 'cairo');
      t.className = 'gx-la-title gx-la-f-' + tf;
      var dot = document.createElement('span');
      dot.className = 'gx-la-dot';
      dot.setAttribute('aria-hidden', 'true');
      var tx = document.createElement('span');
      tx.textContent = title;
      t.append(dot, tx);
      head.appendChild(t);
    }

    var hideClose = !!data.hideClose;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gx-la-close';
    if (!hideClose) head.appendChild(btn);

    card.appendChild(head);

    var imgSrc = String(data.image || '').trim();
    if (imgSrc && (imgSrc.indexOf('data:image/') === 0 || imgSrc.indexOf('/') === 0 || /^https?:\/\//i.test(imgSrc))) {
      var imgWrap = document.createElement('div');
      imgWrap.className = 'gx-la-img-wrap';
      var imgEl = document.createElement('img');
      imgEl.className = 'gx-la-img';
      imgEl.src = imgSrc;
      imgEl.alt = title || 'تنبيه المنصة';
      imgEl.loading = 'eager';
      imgWrap.appendChild(imgEl);
      card.appendChild(imgWrap);
    }

    var bodyTxt = String(data.body || '').trim();
    if (bodyTxt) {
      var body = document.createElement('div');
      var bf = String(data.bodyFont || 'cairo');
      body.className = 'gx-la-body gx-la-f-' + bf;
      body.textContent = bodyTxt;
      card.appendChild(body);
    }

    var sig = String(data.signature || '').trim();
    var actRaw = String(data.actionUrl || '').trim();
    var isReloadAct = actRaw === '#refresh' || actRaw === '#reload';
    var isCloseAct = actRaw === '#close';
    var actUrl = isReloadAct ? '#refresh' : (isCloseAct ? '#close' : safeUrl(actRaw));
    var actText = String(data.actionText || '').trim();
    if (sig || (actUrl && actText)) {
      var foot = document.createElement('div');
      foot.className = 'gx-la-foot' + (!(actUrl && actText) ? ' only-sig' : '');
      if (actUrl && actText) {
        var link = document.createElement('a');
        link.className = 'gx-la-btn';
        link.href = actUrl;
        link.textContent = actText;
        if (isReloadAct) {
          link.addEventListener('click', function (ev) {
            ev.preventDefault();
            if (!sticky) safeSet(DISMISS_PREFIX + id, '1');
            window.location.reload();
          });
        } else if (isCloseAct) {
          link.addEventListener('click', function (ev) {
            ev.preventDefault();
            dismissCard();
          });
        } else {
          if (/^https?:\/\//i.test(actUrl)) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
          link.addEventListener('click', function () {
            if (!sticky) safeSet(DISMISS_PREFIX + id, '1');
          });
        }
        foot.appendChild(link);
      }
      function appendAppleText(parent, str) {
        var re = /(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/gu;
        var last = 0, m;
        while ((m = re.exec(str)) !== null) {
          if (m.index > last) parent.appendChild(document.createTextNode(str.slice(last, m.index)));
          var em = m[0];
          var cps = Array.from(em).map(function (ch) { return ch.codePointAt(0).toString(16); });
          var img = document.createElement('img');
          img.className = 'gx-apple-em';
          img.alt = em;
          img.decoding = 'async';
          img.src = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64/' + cps.join('-') + '.png';
          img.onerror = (function (fallback) {
            return function () {
              if (!this._triedNoFe && this.src.indexOf('-fe0f') !== -1) {
                this._triedNoFe = true;
                this.src = this.src.replace(/-fe0f/g, '');
              } else {
                this.replaceWith(document.createTextNode(fallback));
              }
            };
          })(em);
          parent.appendChild(img);
          last = re.lastIndex;
        }
        if (last < str.length) parent.appendChild(document.createTextNode(str.slice(last)));
      }

      if (sig) {
        var sigBox = document.createElement('span');
        sigBox.className = 'gx-la-sig-box';
        var sp = document.createElement('span');
        var sf = String(data.sigFont || 'ruqaa');
        var su = String(data.sigUnderline || 'none');
        var dec = Array.isArray(data.sigDecor) ? data.sigDecor.slice() : [];
        if (su && su !== 'none' && dec.indexOf('u-' + su) === -1) dec.push('u-' + su);
        sp.className = 'gx-la-sig gx-la-f-' + sf + (dec.length ? (' ' + dec.join(' ')) : '');
        var sIco = String(data.sigIcon || '').trim();
        var wingsEnd = dec.indexOf('d-wings') !== -1 ? ' ✦' : '';
        if (sIco) appendAppleText(sp, sIco + ' ');
        var txtSpan = document.createElement('span');
        txtSpan.className = 'gx-la-sig-txt';
        appendAppleText(txtSpan, sig);
        sp.appendChild(txtSpan);
        if (wingsEnd) sp.appendChild(document.createTextNode(wingsEnd));
        sigBox.appendChild(sp);
        var sSub = String(data.sigSub || '').trim();
        if (sSub) {
          var subEl = document.createElement('span');
          subEl.className = 'gx-la-sig-sub';
          appendAppleText(subEl, sSub);
          sigBox.appendChild(subEl);
        }
        foot.appendChild(sigBox);
      }
      card.appendChild(foot);
    }

    function dismissCard() {
      if (!sticky) safeSet(DISMISS_PREFIX + id, '1');
      if (currentTimer) { clearInterval(currentTimer); currentTimer = null; }
      card.classList.add('is-closing');
      if (isModal) wrap.classList.add('is-closing');
      setTimeout(function () { removeCurrent(); }, 240);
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
    if (parseInt(data.maxShows, 10) > 0) {
      var vKey = 'gx-live-alert-views-' + id;
      safeSet(vKey, String((parseInt(safeGet(vKey), 10) || 0) + 1));
    }
    if (isModal) {
      prevOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      currentEsc = function (e) {
        if (e.key === 'Escape' && !hideClose && !btn.disabled) dismissCard();
      };
      document.addEventListener('keydown', currentEsc);
      if (!hideClose && !btn.disabled) setTimeout(function () { try { btn.focus(); } catch (e) {} }, 60);
    }
  }

  function handlePayload(payload) {
    var serverNow = (payload && typeof payload.serverNow === 'number') ? payload.serverNow : Date.now();
    getSessionStartSrv(serverNow);
    var list = [];
    if (payload && Array.isArray(payload.alerts)) list = payload.alerts;
    else if (payload && typeof payload === 'object') list = [payload];

    var chosen = null;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || !item.active || !item.id || (!item.body && !item.image)) continue;
      if (isNotStarted(item.startsAt) || isExpired(item.expiresAt) || !pageMatches(item.pages)) continue;
      if (!item.sticky && safeGet(DISMISS_PREFIX + String(item.id).trim()) === '1') continue;
      if (!conditionsMatch(item, serverNow)) continue;
      chosen = item;
      break;
    }
    if (!chosen) {
      removeCurrent();
      return;
    }
    var dSec = parseInt(chosen.delaySeconds, 10) || 0;
    if (dSec > 0 && currentKey === null) {
      setTimeout(function () { showAlert(chosen); }, dSec * 1000);
    } else {
      showAlert(chosen);
    }
  }

  function scheduleNext(customMs) {
    if (pollHandle) clearTimeout(pollHandle);
    pollHandle = setTimeout(poll, customMs || pollDelay);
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

    var tParam = '?t=' + Date.now();
    fetch(API_ENDPOINT + tParam, opts)
      .then(function (r) {
        if (r && r.ok) return r.json();
        return fetch(FALLBACK_ENDPOINT + tParam, opts).then(function (r2) { return r2 && r2.ok ? r2.json() : null; });
      })
      .then(function (payload) {
        pollDelay = BASE_POLL_MS;
        handlePayload(payload);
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

  function onMergedAlerts(ev) {
    var detail = ev && ev.detail;
    if (!detail) return;
    pollDelay = MERGED_FALLBACK_MS;
    handlePayload(detail);
    scheduleNext(MERGED_FALLBACK_MS);
  }

  function init() {
    window.addEventListener('gx:alerts', onMergedAlerts);
    if (window.__GX_LAST_ALERTS) {
      onMergedAlerts({ detail: window.__GX_LAST_ALERTS });
    } else {
      // Wait 6s for stats.js initial ping to deliver alerts for free before falling back to /api/alert
      scheduleNext(6000);
    }
    window.addEventListener('online', function () { scheduleNext(5000); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
