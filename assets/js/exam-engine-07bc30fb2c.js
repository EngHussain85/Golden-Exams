/* Golden Exams — Unified Exam Engine (All 5 Subjects + UX Features #1–#8 + Light Mode + Analytics) */
(function () {
  'use strict';

  /* 1) Cloudflare Web Analytics (pages.dev only) */
  (function loadAnalytics() {
    if ((location.hostname || '').indexOf('pages.dev') === -1) return;
    if (document.querySelector('script[data-cf-beacon]')) return;
    var beacon = document.createElement('script');
    beacon.defer = true;
    beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    beacon.setAttribute('data-cf-beacon', '{"token":"3d91c73521284610b6fd07008faecc86"}');
    document.head.appendChild(beacon);
  })();

  var CFG = window.GX_CONFIG || {};
  var figures = window.GX_FIGURES || {};
  var tests = CFG.tests || [];
  var KEY = CFG.keyPrefix || 'gx-exam-v1-';
  var darkKey = KEY + 'dark';
  var ROUTE = CFG.route || 'exam';
  var SUBJ_NAME = CFG.subjectName || document.title;
  var BIDI_DIR = CFG.bidiDir || 'ltr';
  var NOTE_DIR = CFG.noteDir || 'auto';
  var SOURCE_MODE = CFG.sourceMode || 'default';
  var GROUP_LABELS = CFG.groupLabels || {};

  var $ = function (id) { return document.getElementById(id); };
  var select = $('testSelect');
  var quiz = $('quiz');
  var scoreBox = $('score');
  var timer = $('timer');
  var startBtn = $('startTimer');

  var active = 0;
  var done = false;
  var tick = null;
  var examFetch = null;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Ephemeral session state for Retry Wrong (#1) or Custom Mock Exam (#6) */
  var customSession = null; /* { mode: 'retry'|'mock', title, minutes, questions, answers, revealed, done, shuffle, remainingMs, startedAt } */
  var currentFilter = 'all'; /* 'all' | 'wrong' | 'unanswered' | 'flagged' */
  var currentSearch = '';
  var lastAns = -1;

  /* Storage helpers */
  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function safeRemove(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function read(k, d) {
    if (d === undefined) d = {};
    try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; }
  }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* Record first-visit release BEFORE setTheme writes gx-theme / darkKey */
  (function stampFirstVisit() {
    try {
      if (!localStorage.getItem('gx-first-rel')) {
        var hadPrior = false;
        var re = /^(gx-|el-dc-v1-|ob-chapters-v1-|math1-bank-v1-|eng-bank-v1-|dr-bank-v1-|it-bank-v1-|phys-bank-v1-)/;
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k !== 'gx-first-rel' && k !== 'gx-first-visit' && re.test(k)) { hadPrior = true; break; }
        }
        localStorage.setItem('gx-first-rel', hadPrior ? '1' : '2');
        if (!localStorage.getItem('gx-first-visit')) localStorage.setItem('gx-first-visit', hadPrior ? '1' : String(Date.now()));
      }
    } catch (e) {}
  })();

  var mistakesStoreKey = KEY + 'mistakes-v1';
  function getMistakesStore() {
    var st = read(mistakesStoreKey, {});
    return (st && typeof st === 'object') ? st : {};
  }
  function recordMistakeForQuestion(q, qi) {
    var kid = (q && q._fromKid != null) ? String(q._fromKid) : String(kidOf(active));
    var origQi = (q && q._fromQi != null) ? Number(q._fromQi) : Number(qi);
    if (!kid || isNaN(origQi) || origQi < 0) return;
    var st = getMistakesStore();
    if (!st[kid] || typeof st[kid] !== 'object') st[kid] = {};
    if (!st[kid][origQi]) {
      st[kid][origQi] = 1;
      write(mistakesStoreKey, st);
    }
  }
  function clearMistakesForKid(kid) {
    var st = getMistakesStore();
    var k = String(kid);
    if (st[k]) {
      delete st[k];
      write(mistakesStoreKey, st);
    }
  }

  function kidOf(i) { return (tests[i] && tests[i].kid !== undefined) ? tests[i].kid : i; }
  function answerKey(i) { return KEY + 'answers-' + kidOf(i); }
  function remainingKey(i) { return KEY + 'remaining-' + kidOf(i); }
  function startedAtKey(i) { return KEY + 'timer-start-' + kidOf(i); }
  function legacyDeadlineKey(i) { return KEY + 'deadline-' + kidOf(i); }
  function submittedKey(i) { return KEY + 'submitted-' + kidOf(i); }
  function revealedKey(i) { return KEY + 'revealed-' + kidOf(i); }
  function flagKey(i) { return KEY + 'flags-' + kidOf(i); }
  var lastSectionKey = KEY + 'last-section';
  function saveLastSection(i) {
    if (i >= 0 && i < tests.length) safeSet(lastSectionKey, String(kidOf(i)));
  }
  function findSavedSectionIndex() {
    var saved = safeGet(lastSectionKey);
    if (saved !== null && saved !== '') {
      for (var i = 0; i < tests.length; i++) {
        if (String(kidOf(i)) === saved) return i;
      }
    }
    var store = read('gx-progress-v1', null);
    if (store && store.last && store.last.route === ROUTE && typeof store.last.testIndex === 'number') {
      var ti = store.last.testIndex;
      if (ti >= 0 && ti < tests.length) return ti;
    }
    return -1;
  }
  function minutesFor(i) {
    if (customSession) return customSession.minutes || 45;
    return (tests[i] && tests[i].minutes) || 60;
  }
  function testMs(i) { return minutesFor(i) * 60000; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function stripU(s) {
    return String(s == null ? '' : s).replace(/<\/?u>/g, '');
  }

  function fmtU(s) {
    return esc(s).replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g, '<u style="text-decoration-thickness:2px;text-underline-offset:3px;font-weight:700">$1</u>');
  }
  var AR_RUN = /[\u0600-\u06FF][\u0600-\u06FF\s\u060C\u061F\u0640\u064B-\u0652()0-9]*/g;
  function bidi(html) {
    return String(html).replace(AR_RUN, function (m) {
      return '<span class="bidi" dir="' + BIDI_DIR + '">' + m.trim() + '</span>';
    });
  }
  function el(t, c, h) {
    var e = document.createElement(t);
    if (c) e.className = c;
    if (h != null) e.innerHTML = h;
    return e;
  }
  function sameArr(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    var sa = a.slice().sort(function (x, y) { return x - y; });
    var sb = b.slice().sort(function (x, y) { return x - y; });
    for (var i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return false;
    return true;
  }
  function isAnswered(q, v) { return q.multiAnswer ? Array.isArray(v) && v.length > 0 : v !== undefined && v !== null; }
  function isCorrectAnswer(q, v) {
    if (!isAnswered(q, v)) return false;
    return q.multiAnswer ? sameArr(v, q.answer) : v === q.answer;
  }

  /* Current active dataset accessors (seamless between real test and retry/mock session) */
  function activeQuestions() { return customSession ? customSession.questions : (tests[active] ? tests[active].questions : []); }
  function activeTitle() { return customSession ? customSession.title : (tests[active] ? tests[active].title : ''); }
  function getAnswers() { return customSession ? customSession.answers : read(answerKey(active), {}); }
  function setAnswers(d) { if (customSession) customSession.answers = d; else write(answerKey(active), d); }
  function getRevealed() { return customSession ? customSession.revealed : read(revealedKey(active), {}); }
  function setRevealed(r) { if (customSession) customSession.revealed = r; else write(revealedKey(active), r); }
  function getFlags() {
    if (customSession) return customSession.flags || (customSession.flags = {});
    return read(flagKey(active), {});
  }
  function setFlags(f) {
    if (customSession) customSession.flags = f;
    else write(flagKey(active), f);
  }
  function isDone() { return customSession ? !!customSession.done : safeGet(submittedKey(active)) === '1'; }

  /* Progress Sync for Home Dashboard (#4) */
  function syncHomeProgress(points, total) {
    if (customSession) return;
    if (typeof points !== 'number' && answeredCount() === 0 && !done) return;
    var store = read('gx-progress-v1', {});
    store.subjects = store.subjects || {};
    var rec = store.subjects[ROUTE] || { totalTests: tests.length, bestScores: {} };
    rec.totalTests = tests.length;
    rec.bestScores = rec.bestScores || {};
    if (typeof points === 'number' && typeof total === 'number' && total > 0) {
      var k = String(kidOf(active));
      var prev = rec.bestScores[k];
      if (!prev || points >= prev.points) rec.bestScores[k] = { points: points, total: total };
    }
    store.subjects[ROUTE] = rec;
    store.last = {
      route: ROUTE,
      href: '/' + ROUTE + '#t=' + active,
      subjectName: SUBJ_NAME,
      testIndex: active,
      testTitle: activeTitle(),
      updatedAt: Date.now()
    };
    write('gx-progress-v1', store);
  }

  /* Option Ordering (real Fisher-Yates shuffle in Custom Mock Exam when enabled!) */
  function getOptionOrder(q, qi) {
    var list = q.options.map(function (text, i) { return { text: text, i: i }; });
    if (!customSession || !customSession.shuffle) return list;
    var seed = ((customSession.seed || 1337) + (qi + 1) * 104729) >>> 0;
    for (var k = list.length - 1; k > 0; k--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      var j = Math.floor((seed / 4294967296) * (k + 1));
      var tmp = list[k]; list[k] = list[j]; list[j] = tmp;
    }
    return list;
  }

  /* Floating UI elements: top progress bar, interactive navigator chip (#2), toasts */
  var toastBox = el('div', 'toasts');
  toastBox.setAttribute('role', 'status');
  toastBox.setAttribute('aria-live', 'polite');
  var topbar = el('div', 'topbar', '<div class="topfill" id="topfill"></div>');
  var chip = el('button', 'chip');
  chip.type = 'button';
  chip.setAttribute('aria-label', 'Open question navigator');
  chip.setAttribute('title', 'Open question navigator');
  document.body.append(topbar, chip, toastBox);

  function toast(m) {
    var t = el('div', 'toast');
    t.textContent = m;
    toastBox.append(t);
    setTimeout(function () { t.remove(); }, 2700);
    while (toastBox.children.length > 3) toastBox.firstChild.remove();
  }

  /* Inject Review Filter bar, Session Banner, Navigator Modal (#2), Mock Modal (#6) */
  var sessionBar = el('div', 'gx-session-bar');
  sessionBar.id = 'gxSessionBar';
  sessionBar.hidden = true;

  var toolsBar = el('section', 'gx-tools-bar');
  toolsBar.setAttribute('aria-label', 'Filter questions');
  toolsBar.innerHTML =
    '<div class="gx-filter-pills" id="gxFilters" role="group" aria-label="Filter questions">' +
      '<button type="button" class="gx-pill active" data-f="all">All <b id="cntAll">0</b></button>' +
      '<button type="button" class="gx-pill" data-f="wrong">Wrong <b id="cntWrong">0</b></button>' +
      '<button type="button" class="gx-pill" data-f="unanswered">Unanswered <b id="cntUnans">0</b></button>' +
      '<button type="button" class="gx-pill" data-f="flagged">Flagged <b id="cntFlag">0</b></button>' +
    '</div>';

  if (quiz && quiz.parentNode) {
    quiz.parentNode.insertBefore(sessionBar, quiz);
    quiz.parentNode.insertBefore(toolsBar, quiz);
  }

  /* Inject Custom Mock Exam (#6), Reset Current Section, and Reset Subject Progress buttons into .toolbar */
  var toolbarEl = document.querySelector('.toolbar');
  if (toolbarEl) {
    var tbActions = el('div', 'tb-actions');
    tbActions.setAttribute('dir', 'rtl');
    tbActions.setAttribute('role', 'group');
    tbActions.setAttribute('aria-label', 'أدوات الامتحان وإعادة الضبط');

    var mockBtnEl = el('button', 'tb-act-btn tb-mock');
    mockBtnEl.type = 'button';
    mockBtnEl.id = 'mockBtn';
    mockBtnEl.setAttribute('aria-haspopup', 'dialog');
    mockBtnEl.setAttribute('title', 'إنشاء امتحان عشوائي شامل (25 أو 50 سؤال)');
    mockBtnEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>' +
      '<span>امتحان عشوائي</span>';

    var mistakesBtnEl = el('button', 'tb-act-btn tb-mistakes');
    mistakesBtnEl.type = 'button';
    mistakesBtnEl.id = 'mistakesBtn';
    mistakesBtnEl.setAttribute('aria-haspopup', 'dialog');
    mistakesBtnEl.setAttribute('title', 'تكوين امتحان مخصص من الأسئلة اللي غلطت فيها');
    mistakesBtnEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>' +
      '<span>امتحان من أخطائي</span>';

    var resetSecBtnEl = el('button', 'tb-act-btn tb-reset-sec');
    resetSecBtnEl.type = 'button';
    resetSecBtnEl.id = 'resetSectionBtn';
    resetSecBtnEl.setAttribute('title', 'مسح إجابات القسم المفتوح حاليًا فقط');
    resetSecBtnEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>' +
      '<span>مسح إجابات القسم الحالي</span>';

    var resetSubjBtnEl = el('button', 'tb-act-btn tb-reset-subj');
    resetSubjBtnEl.type = 'button';
    resetSubjBtnEl.id = 'resetSubjectBtn';
    resetSubjBtnEl.setAttribute('title', 'مسح تقدم وإجابات كل أقسام المادة');
    resetSubjBtnEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>' +
      '<span>مسح تقدم المادة</span>';

    tbActions.append(mockBtnEl, mistakesBtnEl, resetSecBtnEl, resetSubjBtnEl);
    toolbarEl.append(tbActions);
  }

  /* Question Navigator Modal (#2) */
  var navModal = el('div', 'matnote');
  navModal.id = 'navModal';
  navModal.hidden = true;
  navModal.innerHTML =
    '<div class="matnote-back" data-nav-close="1"></div>' +
    '<div class="matnote-card" role="dialog" aria-modal="true" aria-labelledby="navModalTitle">' +
      '<div class="matnote-head">' +
        '<span class="matnote-title" id="navModalTitle">Question Navigator</span>' +
        '<button class="matnote-x" type="button" data-nav-close="1" aria-label="Close">&times;</button>' +
      '</div>' +
      '<div class="gx-nav-legend">' +
        '<span><i style="background:#3b82f6"></i>Answered</span>' +
        '<span><i style="background:#10b981"></i>Correct</span>' +
        '<span><i style="background:#f43f5e"></i>Wrong</span>' +
        '<span><i style="background:#fbbf24"></i>Flagged</span>' +
      '</div>' +
      '<div class="gx-nav-grid" id="navGrid"></div>' +
    '</div>';
  document.body.append(navModal);

  /* Custom Mock Exam Modal (#6) */
  var mockModal = el('div', 'matnote');
  mockModal.id = 'mockModal';
  mockModal.hidden = true;
  mockModal.innerHTML =
    '<div class="matnote-back" data-mock-close="1"></div>' +
    '<div class="matnote-card" role="dialog" aria-modal="true" aria-labelledby="mockModalTitle" dir="rtl">' +
      '<div class="matnote-head">' +
        '<span class="matnote-title" id="mockModalTitle">🎯 إنشاء امتحان تجريبي عشوائي</span>' +
        '<button class="matnote-x" type="button" data-mock-close="1" aria-label="إغلاق">&times;</button>' +
      '</div>' +
      '<div class="gx-mock-section">' +
        '<span class="gx-mock-label">عدد الأسئلة</span>' +
        '<div class="gx-mock-opts">' +
          '<label class="gx-mock-opt"><input type="radio" name="mockCount" value="25" checked> 25 سؤال</label>' +
          '<label class="gx-mock-opt"><input type="radio" name="mockCount" value="50"> 50 سؤال</label>' +
        '</div>' +
      '</div>' +
      '<div class="gx-mock-section">' +
        '<span class="gx-mock-label">مدة الامتحان</span>' +
        '<div class="gx-mock-opts">' +
          '<label class="gx-mock-opt"><input type="radio" name="mockMin" value="30"> 30 دقيقة</label>' +
          '<label class="gx-mock-opt"><input type="radio" name="mockMin" value="45" checked> 45 دقيقة</label>' +
          '<label class="gx-mock-opt"><input type="radio" name="mockMin" value="60"> 60 دقيقة</label>' +
          '<label class="gx-mock-opt"><input type="radio" name="mockMin" value="120"> ساعتين (120 دقيقة)</label>' +
        '</div>' +
      '</div>' +
      '<div class="gx-mock-section">' +
        '<span class="gx-mock-label">الأقسام المشمولة</span>' +
        '<div class="gx-mock-chaps" id="mockChaps"></div>' +
      '</div>' +
      '<div class="gx-mock-section">' +
        '<label class="gx-mock-opt" style="justify-content:flex-start"><input type="checkbox" id="mockShuffle" checked> خلط ترتيب الاختيارات عشوائيًا</label>' +
      '</div>' +
      '<div class="gx-mock-actions">' +
        '<button type="button" class="btn secondary" data-mock-close="1">إلغاء</button>' +
        '<button type="button" class="btn primary" id="mockStartBtn">ابدأ الامتحان التجريبي</button>' +
      '</div>' +
    '</div>';
  document.body.append(mockModal);

  /* Custom Mistakes Exam Modal (Exam from My Mistakes) */
  var mistakesModal = el('div', 'matnote');
  mistakesModal.id = 'mistakesModal';
  mistakesModal.hidden = true;
  mistakesModal.innerHTML =
    '<div class="matnote-back" data-mst-close="1"></div>' +
    '<div class="matnote-card" role="dialog" aria-modal="true" aria-labelledby="mstModalTitle" dir="rtl">' +
      '<div class="matnote-head">' +
        '<span class="matnote-title" id="mstModalTitle">🎯 تكوين امتحان من أخطائي</span>' +
        '<button class="matnote-x" type="button" data-mst-close="1" aria-label="إغلاق">&times;</button>' +
      '</div>' +
      '<div id="mstBody"></div>' +
    '</div>';
  document.body.append(mistakesModal);

  /* Enhanced Lightbox with Zoom Controls (#8) */
  var lightbox = $('lightbox');
  var lbFrame = $('lightboxFrame');
  var lbScale = 1;
  var lbPctEl = null;
  if (lightbox && !lightbox.querySelector('.gx-lb-bar')) {
    var lbBar = el('div', 'gx-lb-bar');
    lbBar.innerHTML =
      '<button type="button" id="lbZoomOut" aria-label="Zoom out">&minus;</button>' +
      '<span class="gx-lb-pct" id="lbPct">100%</span>' +
      '<button type="button" id="lbZoomIn" aria-label="Zoom in">+</button>' +
      '<button type="button" class="gx-lb-reset" id="lbZoomReset">Reset</button>';
    lightbox.append(lbBar);
    lbPctEl = $('lbPct');
    lbBar.addEventListener('click', function (e) { e.stopPropagation(); });
    $('lbZoomIn').addEventListener('click', function () { setLbZoom(lbScale + 0.35); });
    $('lbZoomOut').addEventListener('click', function () { setLbZoom(lbScale - 0.35); });
    $('lbZoomReset').addEventListener('click', function () { setLbZoom(1); });
    if (lbFrame) {
      lbFrame.addEventListener('wheel', function (e) {
        if (!lightbox.classList.contains('show')) return;
        if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
          e.preventDefault();
          setLbZoom(lbScale + (e.deltaY < 0 ? 0.2 : -0.2));
        }
      }, { passive: false });
      lbFrame.addEventListener('dblclick', function (e) {
        e.stopPropagation();
        setLbZoom(lbScale > 1.05 ? 1 : 2);
      });
    }
  }
  function setLbZoom(next) {
    lbScale = Math.max(1, Math.min(3, Math.round(next * 100) / 100));
    var target = lbFrame && (lbFrame.querySelector('img') || lbFrame.querySelector('svg'));
    if (target) target.style.transform = lbScale === 1 ? '' : 'scale(' + lbScale + ')';
    if (lbPctEl) lbPctEl.textContent = Math.round(lbScale * 100) + '%';
  }
  function openLightboxHtml(html) {
    if (!lbFrame || !lightbox) return;
    lbFrame.innerHTML = html;
    setLbZoom(1);
    lightbox.classList.add('show');
    document.body.style.overflow = 'hidden';
  }
  function openFigure(key) {
    if (!figures[key]) return;
    openLightboxHtml(figures[key]);
  }
  function closeFigure() {
    if (!lightbox || !lightbox.classList.contains('show')) return;
    lightbox.classList.add('closing');
    lightbox.classList.remove('show');
    document.body.style.overflow = '';
    setTimeout(function () {
      lightbox.classList.remove('closing');
      if (lbFrame) lbFrame.innerHTML = '';
      setLbZoom(1);
    }, 180);
  }

  /* Unified Theme (gx-theme, migrating legacy per-subject dark keys) */
  function detectThemeDark() {
    var g = safeGet('gx-theme');
    if (g === 'light') return false;
    if (g === 'dark') return true;
    return safeGet(darkKey) !== '0';
  }
  function setTheme(dark) {
    document.body.classList.toggle('dark-mode', dark);
    document.documentElement.classList.toggle('light-mode', !dark);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0F172A' : '#f1f5f9');
    var btn = $('themeToggle');
    if (btn) {
      btn.innerHTML = dark
        ? '<span aria-hidden="true">☀</span><span>Light mode</span>'
        : '<span aria-hidden="true">☾</span><span>Dark mode</span>';
      btn.setAttribute('aria-pressed', String(dark));
    }
    safeSet('gx-theme', dark ? 'dark' : 'light');
    safeSet(darkKey, dark ? '1' : '0');
  }

  /* Timer Logic */
  function fmt(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function isTimerRunning(i) {
    if (i === undefined) i = active;
    if (customSession) return customSession.startedAt != null;
    return safeGet(startedAtKey(i)) !== null;
  }
  function remainingNow(i) {
    if (i === undefined) i = active;
    if (customSession) {
      var rem = customSession.remainingMs != null ? customSession.remainingMs : testMs(i);
      if (customSession.startedAt != null) rem = Math.max(0, rem - (Date.now() - customSession.startedAt));
      return rem;
    }
    var stored = safeGet(remainingKey(i));
    if (stored === null) {
      var legacy = safeGet(legacyDeadlineKey(i));
      if (legacy !== null) {
        stored = String(Math.max(0, Number(legacy) - Date.now()));
        safeSet(remainingKey(i), stored);
        safeRemove(legacyDeadlineKey(i));
      }
    }
    var remaining = stored === null ? testMs(i) : Math.max(0, Number(stored) || 0);
    if (isTimerRunning(i)) {
      var began = Number(safeGet(startedAtKey(i))) || Date.now();
      remaining = Math.max(0, remaining - (Date.now() - began));
    }
    return remaining;
  }
  function updateTimer() {
    var left = remainingNow(active);
    var running = isTimerRunning(active);
    var tx = fmt(left);
    if (timer.textContent !== tx) {
      timer.textContent = tx;
      if (running && !reduce) {
        timer.classList.remove('tick');
        void timer.offsetWidth;
        timer.classList.add('tick');
      }
    }
    startBtn.classList.toggle('running', running && left > 0);
    timer.classList.toggle('running', running && left > 0);
    timer.classList.toggle('warning', left <= 300000 && left > 0);
    timer.classList.toggle('expired', left <= 0);
    timer.classList.toggle('critical', left <= 60000 && left > 0);
    var strictMock = !!(customSession && customSession.mode === 'mock');
    startBtn.disabled = done || left <= 0 || (strictMock && running);
    var hasStartedBefore = customSession ? (customSession.remainingMs != null && customSession.remainingMs < testMs(active)) : (safeGet(remainingKey(active)) !== null);
    startBtn.textContent = done ? 'Submitted' : left <= 0 ? "Time's up" : (strictMock && running) ? '🔒 Timer locked' : running ? 'Pause timer' : hasStartedBefore ? 'Resume timer' : 'Start timer';
  }
  function startClock() {
    clearInterval(tick);
    if (!isTimerRunning(active) || done) { updateTimer(); return; }
    var update = function () {
      updateTimer();
      if (remainingNow(active) <= 0 && !done) {
        pauseTimer(active);
        submit(true);
        clearInterval(tick);
      }
    };
    update();
    tick = setInterval(update, 1000);
  }
  function startTimer() {
    if (done) return;
    if (customSession && customSession.mode === 'mock' && isTimerRunning(active)) {
      toast('🔒 لا يمكن إيقاف المؤقت أثناء الامتحان التجريبي');
      return;
    }
    if (isTimerRunning(active)) { pauseTimer(active); toast('⏸ Timer paused'); return; }
    var remaining = remainingNow(active);
    if (remaining <= 0) { submit(true); return; }
    if (customSession) {
      customSession.remainingMs = remaining;
      customSession.startedAt = Date.now();
    } else {
      safeSet(remainingKey(active), String(remaining));
      safeSet(startedAtKey(active), String(Date.now()));
    }
    startClock();
    toast('⏱ Timer started — good luck!');
  }
  function pauseTimer(i) {
    if (i === undefined) i = active;
    if (!isTimerRunning(i)) return;
    var remaining = remainingNow(i);
    if (customSession) {
      customSession.remainingMs = remaining;
      customSession.startedAt = null;
    } else {
      safeSet(remainingKey(i), String(remaining));
      safeRemove(startedAtKey(i));
    }
    if (i === active) {
      clearInterval(tick);
      tick = null;
      updateTimer();
      if (remaining <= 0 && !done) submit(true);
    }
  }

  /* Answer counts, Filters (#1 & #8), Navigator counts (#2) */
  function answeredCount() {
    var a = getAnswers();
    var qs = activeQuestions();
    var c = 0;
    for (var i = 0; i < qs.length; i++) if (isAnswered(qs[i], a[i])) c++;
    return c;
  }
  function updateProgress() {
    var qs = activeQuestions();
    var n = qs.length;
    var c = answeredCount();
    var fill = $('topfill');
    if (fill) fill.style.width = (n ? (c / n) * 100 : 0) + '%';
    chip.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>' +
      '<span>' + c + ' / ' + n + ' answered</span>';
    chip.classList.toggle('full', c === n && n > 0);
    if (lastAns !== -1 && c !== lastAns) {
      chip.classList.remove('bump');
      void chip.offsetWidth;
      chip.classList.add('bump');
      if (c === n && lastAns < n && !done) toast('🎯 All questions answered — ready to submit');
    }
    lastAns = c;
    updateFilterCounts();
  }

  function updateFilterCounts() {
    var qs = activeQuestions();
    var ans = getAnswers();
    var rv = getRevealed();
    var flags = getFlags();
    var wrong = 0, unans = 0, flg = 0;
    for (var i = 0; i < qs.length; i++) {
      var q = qs[i];
      var has = isAnswered(q, ans[i]);
      if (!has) unans++;
      if (flags[i]) flg++;
      if ((done || rv[i]) && !isCorrectAnswer(q, ans[i])) wrong++;
    }
    if ($('cntAll')) $('cntAll').textContent = qs.length;
    if ($('cntWrong')) $('cntWrong').textContent = wrong;
    if ($('cntUnans')) $('cntUnans').textContent = unans;
    if ($('cntFlag')) $('cntFlag').textContent = flg;
  }

  function applyFiltersAndSearch() {
    if (currentFilter !== 'all' || currentSearch) {
      if (window.__flushQuestions) window.__flushQuestions();
    }
    var qs = activeQuestions();
    var ans = getAnswers();
    var rv = getRevealed();
    var flags = getFlags();
    var term = currentSearch.trim().toLowerCase();
    var cards = quiz.querySelectorAll('.question');
    var shown = 0;

    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var qi = Number(card.dataset.qi);
      var q = qs[qi];
      if (!q) continue;
      var keep = true;
      if (currentFilter === 'wrong') {
        keep = (done || !!rv[qi]) && !isCorrectAnswer(q, ans[qi]);
      } else if (currentFilter === 'unanswered') {
        keep = !isAnswered(q, ans[qi]);
      } else if (currentFilter === 'flagged') {
        keep = !!flags[qi];
      }
      if (keep && term) {
        var hay = stripU(q.text || '') + ' ' + (q.options || []).join(' ') + ' ' + (q.why || '') + ' ' + (q.n != null ? q.n : (qi + 1));
        keep = hay.toLowerCase().indexOf(term) !== -1;
      }
      card.hidden = !keep;
      if (keep) shown++;
    }

    var empty = quiz.querySelector('.gx-search-empty');
    if (shown === 0 && qs.length > 0) {
      if (!empty) {
        empty = el('div', 'gx-search-empty');
        quiz.append(empty);
      }
      empty.textContent = currentFilter === 'wrong' && !done && !Object.keys(rv).length
        ? 'No graded wrong answers yet — submit the test or use Instant Answer Mode.'
        : 'No questions match the current filter or search.';
    } else if (empty) {
      empty.remove();
    }
  }

  /* Feedback detail builder (supports whyImg, why, Arabic why-ar, source/loc) */
  function buildFeedbackDetail(q) {
    var html = '';
    if (q.whyImg) {
      html += '<button type="button" class="ans-toggle" aria-expanded="false">إظهار الشرح التفصيلي للإجابة الصحيحة</button>' +
        '<div class="ans-box" hidden><div class="ans-fig" role="button" tabindex="0" aria-label="Enlarge the answer and explanation">' +
        '<img src="' + esc(q.whyImg) + '" alt="Answer and explanation from the answer sheet"' +
        (q.ww ? ' width="' + q.ww + '" height="' + q.wh + '"' : '') + ' loading="lazy" decoding="async"></div></div>';
    } else if (q.why) {
      var hasAr = /[\u0600-\u06FF]/.test(q.why);
      html += '<p' + (hasAr ? ' class="why-ar" dir="auto"' : '') + '>' + esc(q.why) + '</p>';
    }
    var src = q.srcLabel || q.pages || '';
    if (src || q._fromTest) {
      var srcOut = (q._fromTest ? '[' + esc(q._fromTest) + '] ' : '') + (src ? bidi(esc(src)) : '');
      var locOut = (q.loc && q.loc !== q.pages) ? ' · Answer in: ' + bidi(esc(q.loc)) : '';
      html += '<p class="source">Source: ' + srcOut + locOut + '</p>';
    }
    return html;
  }

  /* Delegated handler for Math 1 .ans-toggle & .ans-fig lightbox */
  quiz.addEventListener('click', function (e) {
    var tBtn = e.target.closest('.ans-toggle');
    if (tBtn) {
      var box = tBtn.nextElementSibling;
      if (box && box.classList.contains('ans-box')) {
        var open = box.hidden;
        box.hidden = !open;
        tBtn.setAttribute('aria-expanded', String(open));
        tBtn.textContent = open ? 'إخفاء الشرح التفصيلي' : 'إظهار الشرح التفصيلي للإجابة الصحيحة';
      }
      return;
    }
    var aFig = e.target.closest('.ans-fig');
    if (aFig) {
      var img = aFig.querySelector('img');
      if (img) {
        openLightboxHtml('<img src="' + esc(img.getAttribute('src')) + '" alt="' + esc(img.getAttribute('alt') || '') + '" style="max-width:100%;height:auto">');
      }
    }
  });

  function instantReveal(card, qi, restore) {
    var q = activeQuestions()[qi];
    if (!q) return;
    var answers = getAnswers();
    var chosen = answers[qi];
    var correct = q.answer;
    if (!isAnswered(q, chosen)) return;
    var ok = isCorrectAnswer(q, chosen);
    var fb = card.querySelector('.feedback');
    var cl = q.multiAnswer ? correct : [correct];
    var ch = q.multiAnswer ? chosen : [chosen];
    card.querySelectorAll('.opt').forEach(function (l) {
      var inp = l.firstChild;
      var v = Number(inp.value);
      inp.disabled = true;
      l.classList.remove('opt-right', 'opt-wrong');
      if (cl.indexOf(v) !== -1) l.classList.add('opt-right');
      else if (ch.indexOf(v) !== -1) l.classList.add('opt-wrong');
    });
    var correctText = q.multiAnswer ? q.options.filter(function (_, idx) { return correct.indexOf(idx) !== -1; }).join(' + ') : q.options[correct];
    var chosenText = q.multiAnswer ? chosen.map(function (idx) { return q.options[idx]; }).join(' + ') : q.options[chosen];
    var detail = buildFeedbackDetail(q);
    fb.className = 'feedback show ' + (ok ? 'correct' : 'incorrect') + (restore ? '' : ' animate');
    fb.innerHTML = ok
      ? '<strong>Correct · ' + esc(correctText) + '</strong>' + detail
      : '<strong>Incorrect · Correct answer: ' + esc(correctText) + '</strong><p class="source">Your selection: ' + esc(chosenText) + '</p>' + detail;
    card.style.setProperty('--d', '0ms');
    card.classList.remove('is-correct', 'is-wrong');
    card.classList.add(ok ? 'is-correct' : 'is-wrong');
    var rv = getRevealed();
    rv[qi] = 1;
    setRevealed(rv);
    if (!ok) recordMistakeForQuestion(q, qi);
    if (!restore && !customSession && window.GX_STATS && window.GX_STATS.trackInstantAnswer) {
      window.GX_STATS.trackInstantAnswer(kidOf(active), activeTitle(), qi, ok);
    }
    updateFilterCounts();
    if (!restore && !ok) {
      card.classList.remove('flash');
      void card.offsetWidth;
      card.classList.add('flash');
    }
    if (!restore && !window.__bulk && window.innerWidth < 700) {
      setTimeout(function () {
        var r = fb.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 10) fb.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    }
  }

  var testOpenedAt = Date.now();

  function showResults(restore) {
    if (restore === undefined) restore = false;
    if (window.__flushQuestions) window.__flushQuestions();
    var answers = getAnswers();
    var items = activeQuestions();
    var points = 0, answered = 0, wrongIndices = [], qResults = [];

    items.forEach(function (q, qi) {
      var fb = $('fb' + qi);
      var chosen = answers[qi];
      var correct = q.answer;
      var hasAnswer = isAnswered(q, chosen);
      if (hasAnswer) answered++;
      var ok = isCorrectAnswer(q, chosen);
      if (hasAnswer) qResults.push({ i: qi, ok: ok });
      if (ok) points++;
      else {
        wrongIndices.push(qi);
        if (hasAnswer) recordMistakeForQuestion(q, qi);
      }
      if (!fb) return;

      fb.className = 'feedback show ' + (ok ? 'correct' : 'incorrect') + (restore ? '' : ' animate');
      var cd = fb.parentElement;
      cd.style.setProperty('--d', '0ms');
      cd.classList.remove('is-correct', 'is-wrong');
      cd.classList.add(ok ? 'is-correct' : 'is-wrong');
      var cl = q.multiAnswer ? correct : [correct];
      var ch = hasAnswer ? (q.multiAnswer ? chosen : [chosen]) : [];
      cd.querySelectorAll('.opt').forEach(function (l) {
        var v = Number(l.firstChild.value);
        l.classList.remove('opt-right', 'opt-wrong');
        if (cl.indexOf(v) !== -1) l.classList.add('opt-right');
        else if (ch.indexOf(v) !== -1) l.classList.add('opt-wrong');
      });
      if (!restore && !ok) cd.classList.add('flash');

      var correctText = q.multiAnswer ? q.options.filter(function (_, idx) { return correct.indexOf(idx) !== -1; }).join(' + ') : q.options[correct];
      var chosenText = q.multiAnswer
        ? (Array.isArray(chosen) && chosen.length ? chosen.map(function (idx) { return q.options[idx]; }).join(' + ') : 'No answer selected')
        : (chosen === undefined ? 'No answer selected' : q.options[chosen]);
      var detail = buildFeedbackDetail(q);
      fb.innerHTML = ok
        ? '<strong>Correct · ' + esc(correctText) + '</strong>' + detail
        : '<strong>' + (hasAnswer ? 'Review your answer' : 'No answer selected') + ' · Correct answer: ' + esc(correctText) + '</strong><p class="source">Your selection: ' + esc(chosenText) + '</p>' + detail;
    });

    scoreBox.className = 'score show';
    var pct = items.length ? points / items.length : 0;
    var tier = pct >= 0.8 ? 'excellent' : pct >= 0.55 ? 'steady' : 'needs-work';
    var lines = {
      excellent: ['عاش! درجتك حلوة، كمّل بنفس التركيز.', 'برافو عليك! المذاكرة جابت نتيجة.', 'ممتاز! كمّل بنفس الحماس، شغلك حلو.'],
      steady: ['شغلك كويس، راجع اللي لخبطك وهتلاقي نفسك أحسن.', 'قريب جدًا من درجة أعلى؛ كمّل تدريب.', 'محاولة كويسة، بص على إجاباتك وكمل.'],
      'needs-work': ['ولا يهمك، كل محاولة بتعلّمك حاجة. راجع وجرب تاني.', 'خدها واحدة واحدة، وركز على الأسئلة اللي غلطت فيها.', 'لسه قدامك فرصة تحسّن نتيجتك؛ راجع وجرب تاني.']
    };
    var encouragement = lines[tier][Math.floor(Math.random() * lines[tier].length)];
    var retryHtml = wrongIndices.length > 0
      ? '<div class="score-actions">' +
          '<button type="button" class="btn primary" id="retryWrongBtn">🔄 Retry Wrong Questions Only (' + wrongIndices.length + ')</button>' +
          '<button type="button" class="btn secondary" id="filterWrongBtn">Filter Wrong Only</button>' +
        '</div>'
      : '';

    scoreBox.innerHTML =
      '<div class="scoreline">Score: <span class="count">' + points + '</span> / ' + items.length + ' (' + Math.round(pct * 100) + '%)</div>' +
      '<div class="bar"><i style="--w:' + Math.round(pct * 100) + '%"></i></div>' +
      '<p>' + answered + ' of ' + items.length + ' questions answered.</p>' +
      (answered < items.length ? '<p><b>Unanswered questions count toward your score.</b></p>' : '') +
      '<p>' + esc(encouragement) + '</p>' +
      retryHtml;

    var retryBtn = $('retryWrongBtn');
    if (retryBtn) {
      retryBtn.addEventListener('click', function () {
        startRetryWrongSession(wrongIndices);
      });
    }
    var fwBtn = $('filterWrongBtn');
    if (fwBtn) {
      fwBtn.addEventListener('click', function () {
        setFilter('wrong');
        window.scrollTo({ top: toolsBar.offsetTop - 76, behavior: 'smooth' });
      });
    }

    animateScore(points);
    quiz.querySelectorAll('input').forEach(function (inp) { inp.disabled = true; });
    done = true;
    if (customSession) customSession.done = true;
    else {
      safeSet(submittedKey(active), '1');
      if (!restore && window.GX_STATS && window.GX_STATS.trackSubmit) {
        var durSec = Math.max(1, Math.round((Date.now() - testOpenedAt) / 1000));
        window.GX_STATS.trackSubmit({
          kid: kidOf(active),
          title: (tests[active] && tests[active].title) || kidOf(active),
          correct: points,
          total: items.length,
          durationSec: durSec,
          results: qResults
        });
      }
    }
    $('submit').disabled = true;
    startBtn.disabled = true;
    startBtn.textContent = 'Submitted';
    updateFilterCounts();
    syncHomeProgress(points, items.length);

    if (!restore) {
      scoreBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      celebrate(tier, encouragement);
    }
  }

  /* #1 Retry Wrong Questions Only session */
  function startRetryWrongSession(indices) {
    var sourceQs = activeQuestions();
    var picked = indices.map(function (idx) { return sourceQs[idx]; }).filter(Boolean);
    if (!picked.length) return;
    customSession = {
      mode: 'retry',
      title: 'Retry Wrong · ' + activeTitle(),
      minutes: Math.max(10, Math.ceil(picked.length * 1.5)),
      questions: picked,
      answers: {},
      revealed: {},
      flags: {},
      done: false,
      shuffle: false,
      remainingMs: null,
      startedAt: null
    };
    currentFilter = 'all';
    currentSearch = '';
    syncFilterButtons();
    renderNow();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast('🔄 Practicing ' + picked.length + ' missed question' + (picked.length > 1 ? 's' : ''));
  }

  function exitCustomSession() {
    if (!customSession) return;
    clearInterval(tick);
    customSession = null;
    currentFilter = 'all';
    currentSearch = '';
    syncFilterButtons();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function submit(auto) {
    if (done) return;
    if (isTimerRunning(active)) pauseTimer(active);
    showResults(false);
    if (auto) scoreBox.insertAdjacentHTML('afterbegin', '<p><strong>Time expired. This test was submitted automatically.</strong></p>');
  }

  function resetTest() {
    if (customSession) {
      customSession.answers = {};
      customSession.revealed = {};
      customSession.done = false;
      if (customSession.mode === 'mock' || customSession.mode === 'mistakes') {
        customSession.remainingMs = customSession.minutes * 60000;
        customSession.startedAt = Date.now();
      } else {
        customSession.remainingMs = null;
        customSession.startedAt = null;
      }
      renderNow();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    safeRemove(answerKey(active));
    safeRemove(remainingKey(active));
    safeRemove(startedAtKey(active));
    safeRemove(legacyDeadlineKey(active));
    safeRemove(submittedKey(active));
    safeRemove(revealedKey(active));
    clearMistakesForKid(kidOf(active));
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function celebrate(tier, message) {
    var old1 = document.querySelector('.celebrate'); if (old1) old1.remove();
    var old2 = document.querySelector('.celebrate-message'); if (old2) old2.remove();
    var rain = el('div', 'celebrate ' + tier);
    var marks = tier === 'excellent' ? ['🎉', '✨', '⭐', '🎊'] : tier === 'steady' ? ['✨', '🎈', '🌟'] : ['📚', '🌱', '✨'];
    for (var i = 0; i < 28; i++) {
      var bit = el('span');
      bit.textContent = marks[i % marks.length];
      bit.style.setProperty('--x', Math.random() * 100 + 'vw');
      bit.style.setProperty('--d', Math.random() * 0.45 + 's');
      rain.append(bit);
    }
    document.body.append(rain);
    var note = el('div', 'celebrate-message');
    note.textContent = message;
    document.body.append(note);
    setTimeout(function () { rain.remove(); }, 2800);
    setTimeout(function () { note.remove(); }, 2800);
  }

  function animateScore(p) {
    var c = scoreBox.querySelector('.count');
    if (!c || reduce || !p) return;
    var t0 = performance.now();
    function step(t) {
      var k = Math.min(1, (t - t0) / 700);
      c.textContent = Math.round(p * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    }
    c.textContent = 0;
    requestAnimationFrame(step);
  }

  function syncCard(card, qi) {
    var v = getAnswers()[qi];
    var q = activeQuestions()[qi];
    card.classList.toggle('answered', q ? isAnswered(q, v) : false);
    card.querySelectorAll('.opt').forEach(function (l) { l.classList.toggle('selected', l.firstChild.checked); });
  }

  function afterAnswer(label, card, qi) {
    syncCard(card, qi);
    label.classList.remove('pop');
    void label.offsetWidth;
    if (label.firstChild.checked) label.classList.add('pop');
    var n = card.querySelector('.num');
    if (n) { n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop'); }
    updateProgress();
    syncHomeProgress();
  }

  function observeCards() {
    var cs = [].slice.call(quiz.querySelectorAll('.reveal'));
    if (reduce || !('IntersectionObserver' in window)) {
      cs.forEach(function (c) { c.classList.remove('reveal'); });
      return;
    }
    var io = new IntersectionObserver(function (es) {
      es.filter(function (e) { return e.isIntersecting; }).forEach(function (e, k) {
        var c = e.target;
        io.unobserve(c);
        c.style.transitionDelay = Math.min(k, 6) * 40 + 'ms';
        c.classList.add('in');
        setTimeout(function () { c.classList.remove('reveal', 'in'); c.style.transitionDelay = ''; }, 500);
      });
    }, { rootMargin: '0px 0px -4% 0px', threshold: 0.04 });
    cs.forEach(function (c) { io.observe(c); });
  }

  function askConfirm(title, msg, okText) {
    return new Promise(function (res) {
      var m = el('div', 'modal',
        '<div class="box" role="alertdialog" aria-modal="true"><h3>' + title + '</h3><p>' + msg + '</p>' +
        '<div class="row"><button type="button" class="btn secondary" data-v="0">Cancel</button>' +
        '<button type="button" class="btn primary" data-v="1">' + okText + '</button></div></div>');
      function close(v) {
        document.removeEventListener('keydown', kd);
        m.classList.add('out');
        setTimeout(function () { m.remove(); res(v); }, 160);
      }
      function kd(e) { if (e.key === 'Escape') close(false); }
      document.addEventListener('keydown', kd);
      m.addEventListener('click', function (e) {
        if (e.target === m) close(false);
        var b = e.target.closest('button');
        if (b) close(b.dataset.v === '1');
      });
      document.body.append(m);
      m.querySelector('.primary').focus();
    });
  }

  /* Build individual question card with Bookmark (#3) & Report (#7) */
  function buildQuestionCard(q, qi, answers, flags) {
    var card = el('article', 'question');
    card.dataset.qi = String(qi);
    card.id = 'qcard-' + qi;
    if (flags[qi]) card.classList.add('is-flagged');

    var qNumLabel = q.n != null ? q.n : (qi + 1);
    var head = el('div', 'qhead');
    var num = el('span', 'num');
    num.textContent = qNumLabel;

    var tw = el('div');
    var title = el('div', 'qtitle');
    title.setAttribute('aria-label', stripU(q.text));
    if (q.text && q.text.indexOf('<u>') !== -1) title.innerHTML = fmtU(q.text);
    else title.textContent = q.text;

    var badges = el('div', 'badges');
    var dt = q.difficulty === 'Easy' ? 'easy' : q.difficulty === 'Medium' ? 'medium' : q.difficulty === 'Hard' ? 'hard' : '';
    var badgesHtml = (q.difficulty ? '<span class="tag ' + dt + '">' + esc(q.difficulty) + '</span>' : '') +
      (q.multiAnswer ? '<span class="tag">Select 2 answers</span>' : '') +
      (q._fromTest ? '<span class="tag">' + esc(q._fromTest) + '</span>' : '');
    badges.innerHTML = badgesHtml;

    var qm = el('div', 'qmeta');
    if (SOURCE_MODE === 'behaviors') {
      var srcLine = q.noPage ? (q.srcLabel || q.pages || '') : (q.fromLecture ? ('Written from ' + (q.loc || 'the lecture')) : ((q.srcLabel || q.pages || '') + (q.loc ? ' · ' + q.loc : '')));
      if (srcLine) qm.innerHTML = '<span>Source: ' + esc(srcLine) + '</span>';
    } else if (q.srcLabel || q.pages) {
      qm.innerHTML = '<span>Source: ' + bidi(esc(q.srcLabel || q.pages)) + '</span>';
    }

    tw.append(title, badges, qm);
    if (q.note) {
      var nt = el('p', 'qnote');
      nt.dir = NOTE_DIR;
      if (NOTE_DIR === 'rtl') nt.lang = 'ar';
      nt.textContent = q.note;
      tw.append(nt);
    }

    /* Bookmark (#3) for flagging questions to review */
    var tools = el('div', 'q-card-tools');
    var flagBtn = el('button', 'q-tool-btn' + (flags[qi] ? ' flagged' : ''));
    flagBtn.type = 'button';
    flagBtn.setAttribute('aria-label', 'Bookmark question ' + qNumLabel);
    flagBtn.setAttribute('aria-pressed', String(!!flags[qi]));
    flagBtn.setAttribute('title', 'Bookmark / Flag for review');
    flagBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="' + (flags[qi] ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
    flagBtn.addEventListener('click', function () {
      var fl = getFlags();
      if (fl[qi]) delete fl[qi]; else fl[qi] = 1;
      setFlags(fl);
      var on = !!fl[qi];
      flagBtn.classList.toggle('flagged', on);
      flagBtn.setAttribute('aria-pressed', String(on));
      flagBtn.querySelector('svg').setAttribute('fill', on ? 'currentColor' : 'none');
      card.classList.toggle('is-flagged', on);
      updateFilterCounts();
      if (on && !customSession && window.GX_STATS && window.GX_STATS.trackFlag) {
        window.GX_STATS.trackFlag(kidOf(active), qi);
      }
      if (currentFilter === 'flagged') applyFiltersAndSearch();
      toast(on ? '🔖 Question #' + qNumLabel + ' flagged for review' : 'Flag removed');
    });

    tools.append(flagBtn);
    head.append(num, tw, tools);
    card.append(head);

    if (q.passage) {
      var pd = el('details', 'q-passage');
      if (q.passageOpen) pd.open = true;
      var ps = el('summary');
      ps.textContent = q.passageNo ? ('Passage ' + q.passageNo) : 'Passage';
      var pb = el('div', 'q-passage-body');
      if (q.passage.indexOf('<u>') !== -1) pb.innerHTML = fmtU(q.passage);
      else pb.textContent = q.passage;
      pd.append(ps, pb);
      card.append(pd);
    }

    if (q.image) {
      var bImg = el('button', 'diagram-button math-fig');
      bImg.type = 'button';
      bImg.setAttribute('aria-label', 'Enlarge the question image');
      bImg.innerHTML = '<img src="' + esc(q.image) + '"' + (q.iw ? ' width="' + q.iw + '" height="' + q.ih + '"' : '') + ' alt="Question figure ' + qNumLabel + '" loading="lazy" decoding="async">';
      bImg.addEventListener('click', function () {
        openLightboxHtml('<img src="' + esc(q.image) + '"' + (q.iw ? ' width="' + q.iw + '" height="' + q.ih + '"' : '') + ' alt="Question figure ' + qNumLabel + '" style="max-width:100%;height:auto">');
      });
      card.append(bImg);
    }

    if (q.figure && figures[q.figure]) {
      var bFig = el('button', 'diagram-button');
      bFig.type = 'button';
      bFig.setAttribute('aria-label', 'Enlarge the question figure');
      bFig.innerHTML = figures[q.figure] + '<span class="diagram-hint">Tap to enlarge</span>';
      bFig.addEventListener('click', function () { openFigure(q.figure); });
      card.append(bFig);
    }

    var opts = el('div', 'opts');
    getOptionOrder(q, qi).forEach(function (optObj) {
      var text = optObj.text;
      var origIdx = optObj.i;
      var label = el('label', 'opt');
      var input = el('input');
      input.type = q.multiAnswer ? 'checkbox' : 'radio';
      input.name = 'q' + qi + (q.multiAnswer ? '[]' : '');
      input.value = origIdx;
      var selected = answers[qi];
      input.checked = q.multiAnswer ? (Array.isArray(selected) && selected.indexOf(origIdx) !== -1) : (selected === origIdx);
      input.disabled = done;
      label.classList.toggle('selected', input.checked);
      input.addEventListener('change', function () {
        var d = getAnswers();
        if (q.multiAnswer) {
          var cur = Array.isArray(d[qi]) ? d[qi].slice() : [];
          if (input.checked && cur.indexOf(origIdx) === -1) cur.push(origIdx);
          if (!input.checked) { var at = cur.indexOf(origIdx); if (at >= 0) cur.splice(at, 1); }
          d[qi] = cur.sort(function (a, b) { return a - b; });
        } else {
          d[qi] = origIdx;
        }
        setAnswers(d);
        afterAnswer(label, card, qi);
        if (instantMode && !done && (q.multiAnswer ? d[qi].length >= q.answer.length : true)) {
          instantReveal(card, qi, false);
        }
      });
      var sp = el('span');
      sp.textContent = text;
      label.append(input, sp);
      opts.append(label);
    });
    card.append(opts);

    var fb = el('div', 'feedback');
    fb.id = 'fb' + qi;
    card.append(fb);
    card.classList.add('reveal');
    syncCard(card, qi);
    return card;
  }

  /* Main Render Pipeline */
  function render() {
    if (customSession) return renderNow();
    active = Number(select.value) || 0;
    saveLastSection(active);
    var t = tests[active];
    if (t && (!t.questions || t.questions.length === 0)) {
      if (!t.url) { t.questions = []; return renderNow(); }
      quiz.innerHTML = '<div class="exam-loading" style="padding:22px;text-align:center">Loading the test<span class="ldots"><i>.</i><i>.</i><i>.</i></span></div>';
      if (!examFetch || examFetch.i !== active) {
        var idx = active;
        examFetch = { i: idx };
        fetch(t.url).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (d) {
          t.questions = d.questions || [];
          if (d.minutes) t.minutes = d.minutes;
          examFetch = null;
          if (active === idx && !customSession) {
            renderNow();
            updateProgress();
          }
        }).catch(function () {
          examFetch = null;
          quiz.innerHTML = '<div class="exam-loading" style="padding:22px;text-align:center">Could not load the test. Check your connection and try again.</div>';
        });
      }
      return;
    }
    renderNow();
  }

  function renderNow() {
    clearInterval(tick);
    if (!customSession) {
      active = Number(select.value) || 0;
      testOpenedAt = Date.now();
      if (window.GX_STATS && window.GX_STATS.trackStart && tests[active]) {
        window.GX_STATS.trackStart(kidOf(active), tests[active].title);
      }
    }
    done = isDone();
    quiz.innerHTML = '';
    scoreBox.className = 'score';
    scoreBox.innerHTML = '';

    /* Update session banner if Retry Wrong, Mistakes Exam, or Custom Mock Exam */
    if (customSession) {
      sessionBar.hidden = false;
      var icon = customSession.mode === 'mock' ? '🎯' : customSession.mode === 'mistakes' ? '📝' : '🔄';
      sessionBar.innerHTML = '<span>' + icon + ' ' + esc(customSession.title) + ' (' + customSession.questions.length + ' questions)</span>' +
        '<button type="button" class="btn secondary" id="exitSessionBtn">Back to normal sections</button>';
      $('exitSessionBtn').addEventListener('click', exitCustomSession);
    } else {
      sessionBar.hidden = true;
      sessionBar.innerHTML = '';
    }

    var qs = activeQuestions();
    var answers = getAnswers();
    var flags = getFlags();
    if ($('meta')) $('meta').textContent = qs.length + ' questions · ' + minutesFor(active) + ' min';

    var currentGroup = '';
    var idx = 0;
    var CHUNK = 12;
    var lzDone = false;

    function buildRange() {
      var end = Math.min(qs.length, idx + CHUNK);
      var frag = document.createDocumentFragment();
      var added = [];
      for (; idx < end; idx++) {
        var q = qs[idx];
        var g = q.section === 'exam' ? 'exam' : (q.group || 'practice');
        if (!customSession && g !== currentGroup) {
          currentGroup = g;
          var lbl = GROUP_LABELS[g];
          if (lbl) {
            var gh = el('h2', 'group-title');
            gh.textContent = lbl;
            frag.append(gh);
          }
        }
        var card = buildQuestionCard(q, idx, answers, flags);
        added.push(card);
        frag.append(card);
      }
      quiz.append(frag);
      if (!done && added.length) {
        var rvNow = getRevealed();
        var ansNow = getAnswers();
        added.forEach(function (c) {
          var qi = Number(c.dataset.qi);
          var qObj = qs[qi];
          if (rvNow[qi] || (instantMode && qObj && isAnswered(qObj, ansNow[qi]))) {
            instantReveal(c, qi, true);
          }
        });
      }
    }

    function finishLoad() {
      if (lzDone) return;
      lzDone = true;
      observeCards();
      if (!done) {
        var rv = getRevealed();
        quiz.querySelectorAll('.question').forEach(function (c) {
          var qi = Number(c.dataset.qi);
          if (rv[qi] && !c.classList.contains('is-correct') && !c.classList.contains('is-wrong')) {
            instantReveal(c, qi, true);
          }
        });
      }
      $('submit').disabled = done;
      if (done) showResults(true);
      else if (isTimerRunning(active)) startClock();
      else if (!customSession && safeGet(remainingKey(active)) !== null && remainingNow(active) <= 0) submit(true);
    }

    var lzObs = ('IntersectionObserver' in window) ? new IntersectionObserver(function (es) {
      if (es.some(function (e) { return e.isIntersecting; })) lzNext();
    }, { rootMargin: '900px 0px' }) : null;

    function lzFlush() {
      while (idx < qs.length) buildRange();
      if (lzObs) lzObs.disconnect();
      finishLoad();
    }
    function lzNext() {
      buildRange();
      if (idx >= qs.length) {
        if (lzObs) lzObs.disconnect();
        finishLoad();
        return;
      }
      if (lzObs) {
        var cards = quiz.querySelectorAll('.question');
        var last = cards[cards.length - 1];
        lzObs.disconnect();
        if (last) lzObs.observe(last);
      } else {
        lzFlush();
      }
    }
    window.__flushQuestions = lzFlush;

    lastAns = -1;
    updateProgress();
    syncNav();
    $('submit').disabled = false;
    $('clear').disabled = false;
    updateTimer();

    if (done || currentFilter !== 'all' || currentSearch) lzFlush();
    else { lzNext(); if (idx >= qs.length) finishLoad(); else observeCards(); }

    if (currentFilter !== 'all' || currentSearch) applyFiltersAndSearch();
    if (!qs.length) {
      quiz.innerHTML = '<div class="exam-loading" style="padding:20px;text-align:center">No questions in this section yet.</div>';
    }
    syncHomeProgress();
  }

  /* #2 Question Navigator Modal Logic */
  function openNavigator() {
    var grid = $('navGrid');
    if (!grid) return;
    var qs = activeQuestions();
    var ans = getAnswers();
    var rv = getRevealed();
    var flags = getFlags();
    grid.innerHTML = '';
    var frag = document.createDocumentFragment();
    qs.forEach(function (q, qi) {
      var cell = el('button', 'gx-nav-cell');
      cell.type = 'button';
      cell.textContent = q.n != null ? q.n : (qi + 1);
      var has = isAnswered(q, ans[qi]);
      if (done || rv[qi]) {
        cell.classList.add(isCorrectAnswer(q, ans[qi]) ? 'st-ok' : 'st-bad');
      } else if (has) {
        cell.classList.add('st-ans');
      }
      if (flags[qi]) cell.classList.add('is-flag');
      cell.addEventListener('click', function () {
        navModal.hidden = true;
        if (currentFilter !== 'all') {
          currentFilter = 'all';
          syncFilterButtons();
          applyFiltersAndSearch();
        }
        if (window.__flushQuestions) window.__flushQuestions();
        var target = $('qcard-' + qi);
        if (target) target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      });
      frag.append(cell);
    });
    grid.append(frag);
    navModal.hidden = false;
    var x = navModal.querySelector('.matnote-x');
    if (x) x.focus();
  }
  chip.addEventListener('click', openNavigator);
  navModal.querySelectorAll('[data-nav-close]').forEach(function (b) {
    b.addEventListener('click', function () { navModal.hidden = true; chip.focus(); });
  });

  /* Filter Pills (All / Wrong / Unanswered / Flagged) */
  function syncFilterButtons() {
    var box = $('gxFilters');
    if (!box) return;
    box.querySelectorAll('.gx-pill').forEach(function (b) {
      b.classList.toggle('active', b.dataset.f === currentFilter);
    });
  }
  function setFilter(f) {
    currentFilter = f;
    syncFilterButtons();
    applyFiltersAndSearch();
  }
  var filterBox = $('gxFilters');
  if (filterBox) {
    filterBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-f]');
      if (b) setFilter(b.dataset.f);
    });
  }

  /* Reset Current Section Answers Button */
  var resetSectionBtn = $('resetSectionBtn');
  if (resetSectionBtn) {
    function hasCurrentSectionProgress() {
      if (customSession) {
        return Object.keys(customSession.answers || {}).length > 0 ||
          Object.keys(customSession.flags || {}).length > 0 ||
          !!customSession.done ||
          customSession.remainingMs != null;
      }
      if (safeGet(submittedKey(active)) === '1') return true;
      if (safeGet(remainingKey(active)) !== null || safeGet(startedAtKey(active)) !== null) return true;
      if (Object.keys(read(answerKey(active), {})).length > 0) return true;
      if (Object.keys(read(flagKey(active), {})).length > 0) return true;
      return false;
    }
    resetSectionBtn.addEventListener('click', function () {
      if (!hasCurrentSectionProgress()) {
        toast('لا توجد إجابات محفوظة في هذا القسم بالفعل');
        return;
      }
      askConfirm(
        'مسح إجابات القسم الحالي؟',
        'سيتم مسح إجاباتك ودرجتك والمؤقت والأسئلة المعلّمة في قسم <b>' + esc(activeTitle()) + '</b> فقط. لن تتأثر باقي الأقسام.',
        'نعم، امسح القسم'
      ).then(function (ok) {
        if (!ok) return;
        clearInterval(tick);
        tick = null;
        currentFilter = 'all';
        syncFilterButtons();
        if (customSession) {
          customSession.answers = {};
          customSession.revealed = {};
          customSession.flags = {};
          customSession.done = false;
          if (customSession.mode === 'mock' || customSession.mode === 'mistakes') {
            customSession.remainingMs = customSession.minutes * 60000;
            customSession.startedAt = Date.now();
          } else {
            customSession.remainingMs = null;
            customSession.startedAt = null;
          }
          renderNow();
        } else {
          safeRemove(flagKey(active));
          var store = read('gx-progress-v1', {});
          var k = String(kidOf(active));
          if (store.subjects && store.subjects[ROUTE] && store.subjects[ROUTE].bestScores) {
            delete store.subjects[ROUTE].bestScores[k];
          }
          if (store.last && store.last.route === ROUTE && store.last.testIndex === active) {
            delete store.last;
          }
          write('gx-progress-v1', store);
          resetTest();
        }
        toast('🧹 تم مسح إجابات القسم الحالي فقط');
      });
    });
  }

  /* Reset Entire Subject Progress Button */
  var resetSubjectBtn = $('resetSubjectBtn');
  if (resetSubjectBtn) {
    function hasAnySubjectProgress() {
      for (var i = 0; i < tests.length; i++) {
        if (safeGet(submittedKey(i)) === '1') return true;
        if (safeGet(remainingKey(i)) !== null || safeGet(startedAtKey(i)) !== null) return true;
        var a = read(answerKey(i), {});
        if (Object.keys(a).length > 0) return true;
        var f = read(flagKey(i), {});
        if (Object.keys(f).length > 0) return true;
      }
      if (Object.keys(getMistakesStore()).length > 0) return true;
      var store = read('gx-progress-v1', {});
      return !!(store.subjects && store.subjects[ROUTE]);
    }
    resetSubjectBtn.addEventListener('click', function () {
      if (!hasAnySubjectProgress()) {
        toast('لا يوجد تقدم محفوظ في هذه المادة بالفعل');
        return;
      }
      askConfirm(
        'مسح تقدم المادة بالكامل؟',
        'سيتم مسح جميع إجاباتك ودرجاتك والمؤقتات والأسئلة المعلّمة في كل أقسام مادة <b>' + esc(SUBJ_NAME) + '</b> فقط. لن تتأثر باقي المواد أو إعدادات الثيم.',
        'نعم، امسح التقدم'
      ).then(function (ok) {
        if (!ok) return;
        clearInterval(tick);
        tick = null;
        customSession = null;
        currentFilter = 'all';
        currentSearch = '';
        syncFilterButtons();
        for (var i = 0; i < tests.length; i++) {
          safeRemove(answerKey(i));
          safeRemove(remainingKey(i));
          safeRemove(startedAtKey(i));
          safeRemove(legacyDeadlineKey(i));
          safeRemove(submittedKey(i));
          safeRemove(revealedKey(i));
          safeRemove(flagKey(i));
        }
        safeRemove(mistakesStoreKey);
        var store = read('gx-progress-v1', {});
        if (store.subjects && store.subjects[ROUTE]) delete store.subjects[ROUTE];
        if (store.last && store.last.route === ROUTE) delete store.last;
        write('gx-progress-v1', store);
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('🧹 تم مسح تقدم مادة ' + SUBJ_NAME + ' بالكامل');
      });
    });
  }

  /* #6 Custom Mock Exam Builder */
  var mockBtn = $('mockBtn');
  var mockChaps = $('mockChaps');
  if (mockBtn && mockChaps) {
    mockBtn.addEventListener('click', function () {
      mockChaps.innerHTML = tests.map(function (t, i) {
        return '<label class="gx-mock-chap"><input type="checkbox" value="' + i + '" checked><span>' + esc(t.title) + '</span></label>';
      }).join('');
      mockModal.hidden = false;
    });
    mockModal.querySelectorAll('[data-mock-close]').forEach(function (b) {
      b.addEventListener('click', function () { mockModal.hidden = true; });
    });
    $('mockStartBtn').addEventListener('click', function () {
      var selIdxs = [].slice.call(mockChaps.querySelectorAll('input:checked')).map(function (el) { return Number(el.value); });
      if (!selIdxs.length) { toast('اختار قسم واحد على الأقل'); return; }
      var wantCount = Number((mockModal.querySelector('input[name="mockCount"]:checked') || { value: 25 }).value) || 25;
      var wantMin = Number((mockModal.querySelector('input[name="mockMin"]:checked') || { value: 45 }).value) || 45;
      var wantShuffle = !!($('mockShuffle') && $('mockShuffle').checked);
      var btn = $('mockStartBtn');
      btn.disabled = true;
      btn.textContent = 'جاري تجهيز الامتحان...';

      Promise.all(selIdxs.map(function (ti) {
        var t = tests[ti];
        if (t.questions && t.questions.length) return Promise.resolve({ ti: ti, title: t.title, qs: t.questions });
        return fetch(t.url).then(function (r) { return r.json(); }).then(function (d) {
          t.questions = d.questions || [];
          return { ti: ti, title: t.title, qs: t.questions };
        });
      })).then(function (sets) {
        var pool = [];
        sets.forEach(function (s) {
          var fk = String(kidOf(s.ti));
          s.qs.forEach(function (q, origQi) {
            var copy = Object.assign({}, q, { _fromTest: s.title, _fromKid: fk, _fromQi: origQi });
            pool.push(copy);
          });
        });
        /* Fisher-Yates shuffle pool */
        for (var i = pool.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
        }
        var chosen = pool.slice(0, Math.min(wantCount, pool.length));
        chosen.forEach(function (q, idx) { q.n = idx + 1; });
        customSession = {
          mode: 'mock',
          title: 'Custom Mock Exam (' + chosen.length + ' Qs)',
          minutes: wantMin,
          questions: chosen,
          answers: {},
          revealed: {},
          flags: {},
          done: false,
          shuffle: wantShuffle,
          seed: (Date.now() & 0xffffff),
          remainingMs: wantMin * 60000,
          startedAt: Date.now()
        };
        mockModal.hidden = true;
        btn.disabled = false;
        btn.textContent = 'ابدأ الامتحان التجريبي';
        currentFilter = 'all';
        currentSearch = '';
        syncFilterButtons();
        renderNow();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('🎯 Mock Exam started — ' + chosen.length + ' Qs · timer running!');
      }).catch(function () {
        btn.disabled = false;
        btn.textContent = 'ابدأ الامتحان التجريبي';
        toast('تعذّر تحميل بعض الأقسام، تأكد من الاتصال بالإنترنت');
      });
    });
  }

  /* Custom Mistakes Exam Builder (Exam from My Mistakes) */
  var mistakesBtn = $('mistakesBtn');
  var mstBody = $('mstBody');
  if (mistakesBtn && mstBody) {
    mistakesModal.querySelectorAll('[data-mst-close]').forEach(function (b) {
      b.addEventListener('click', function () { mistakesModal.hidden = true; });
    });

    function collectSubjectMistakes() {
      var persisted = getMistakesStore();
      var toLoad = [];
      for (var ti = 0; ti < tests.length; ti++) {
        var t = tests[ti];
        var kid = String(kidOf(ti));
        var hasSubmitted = safeGet(submittedKey(ti)) === '1';
        var revObj = read(revealedKey(ti), {});
        var hasRev = revObj && typeof revObj === 'object' && Object.keys(revObj).length > 0;
        var hasPersisted = persisted[kid] && Object.keys(persisted[kid]).length > 0;
        if ((hasSubmitted || hasRev || hasPersisted) && (!t.questions || !t.questions.length) && t.url) {
          toLoad.push(ti);
        }
      }

      return Promise.all(toLoad.map(function (ti) {
        var t = tests[ti];
        return fetch(t.url).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (d) {
          t.questions = d.questions || [];
        });
      })).then(function () {
        var byTest = [];
        var allMistakes = [];
        var updatedStore = getMistakesStore();
        var storeDirty = false;

        for (var ti = 0; ti < tests.length; ti++) {
          var t = tests[ti];
          var kid = String(kidOf(ti));
          var qs = t.questions || [];
          var ans = read(answerKey(ti), {});
          var isSub = safeGet(submittedKey(ti)) === '1';
          var rv = read(revealedKey(ti), {});
          var pMap = (updatedStore[kid] && typeof updatedStore[kid] === 'object') ? updatedStore[kid] : {};
          var secList = [];

          for (var qi = 0; qi < qs.length; qi++) {
            var q = qs[qi];
            var gradedWrong = (isSub || !!rv[qi]) && isAnswered(q, ans[qi]) && !isCorrectAnswer(q, ans[qi]);
            if (gradedWrong && !pMap[qi]) {
              pMap[qi] = 1;
              updatedStore[kid] = pMap;
              storeDirty = true;
            }
            if (gradedWrong || pMap[qi]) {
              var copy = Object.assign({}, q, { _fromTest: t.title, _fromKid: kid, _fromQi: qi });
              secList.push(copy);
              allMistakes.push(copy);
            }
          }
          byTest.push({ ti: ti, title: t.title, list: secList });
        }

        if (storeDirty) write(mistakesStoreKey, updatedStore);
        return { byTest: byTest, allMistakes: allMistakes };
      });
    }

    function renderMistakesModal(data) {
      var total = data.allMistakes.length;
      if (!total) {
        mstBody.innerHTML =
          '<div class="gx-mst-empty">' +
            '<div class="gx-mst-empty-ico" aria-hidden="true">✨</div>' +
            '<p class="gx-mst-empty-title">لا توجد أخطاء مسجّلة لك في هذه المادة حتى الآن</p>' +
            '<p class="gx-mst-empty-sub">حلّ الأسئلة في أي شابتر أو امتحان عشوائي (في وضع الإجابة الفورية أو بعد تسليم الامتحان)، وأي سؤال تغلط فيه هيتجمّع هنا تلقائيًا عشان تمتحن عليه.</p>' +
          '</div>' +
          '<div class="gx-mock-actions">' +
            '<button type="button" class="btn secondary" data-mst-close="1">إغلاق</button>' +
          '</div>';
        mstBody.querySelectorAll('[data-mst-close]').forEach(function (b) {
          b.addEventListener('click', function () { mistakesModal.hidden = true; });
        });
        return;
      }

      var chapsHtml = data.byTest.map(function (item) {
        var cnt = item.list.length;
        var emptyAttr = cnt === 0 ? ' disabled data-empty="1"' : '';
        var cls = 'gx-mock-chap gx-mst-chap' + (cnt === 0 ? ' is-empty' : '');
        return '<label class="' + cls + '">' +
          '<input type="checkbox" class="mst-chap-chk" value="' + item.ti + '"' + emptyAttr + '>' +
          '<span class="gx-mst-chap-name">' + esc(item.title) + '</span>' +
          '<span class="gx-mst-chap-cnt">' + cnt + '</span>' +
        '</label>';
      }).join('');

      mstBody.innerHTML =
        '<div class="gx-mock-section">' +
          '<span class="gx-mock-label">مصدر الأسئلة (الأقسام / الشباتر)</span>' +
          '<label class="gx-mst-random" id="mstRandomWrap">' +
            '<input type="checkbox" id="mstRandomChk">' +
            '<span class="gx-mst-random-txt">' +
              '<b>اختيار عشوائي من جميع أقسام المادة</b>' +
              '<small>تفعيل هذا الخيار يقفل قوائم اختيار الأقسام بالأسفل ويسحب عشوائيًا من كل أخطائك</small>' +
            '</span>' +
            '<span class="gx-mst-badge">' + total + ' خطأ</span>' +
          '</label>' +
        '</div>' +
        '<div class="gx-mock-section">' +
          '<div class="gx-mst-sec-head">' +
            '<span class="gx-mock-label" style="margin:0">أو اختر الشباتر / الأقسام بنفسك</span>' +
            '<span class="gx-mst-lock-note" id="mstLockNote" hidden>🔒 مقفلة لتفعيل الاختيار العشوائي</span>' +
          '</div>' +
          '<div class="gx-mock-chaps gx-mst-chaps" id="mstChaps">' + chapsHtml + '</div>' +
        '</div>' +
        '<div class="gx-mock-section">' +
          '<div class="gx-mst-sec-head">' +
            '<label class="gx-mock-label" for="mstCountInput" style="margin:0">عدد الأسئلة اللي هتمتحن عليها</label>' +
            '<span class="gx-mst-avail" id="mstAvailTxt">المتاح حسب اختيارك: <b>0</b> سؤال</span>' +
          '</div>' +
          '<div class="gx-mst-presets" id="mstPresets">' +
            '<button type="button" class="gx-mst-preset" data-n="5">5</button>' +
            '<button type="button" class="gx-mst-preset" data-n="10">10</button>' +
            '<button type="button" class="gx-mst-preset" data-n="15">15</button>' +
            '<button type="button" class="gx-mst-preset" data-n="20">20</button>' +
            '<button type="button" class="gx-mst-preset gx-mst-preset-all" data-n="all">كل المتاح</button>' +
          '</div>' +
          '<input type="number" id="mstCountInput" class="gx-mst-num" min="1" step="1" inputmode="numeric" placeholder="اكتب عدد الأسئلة أو اختر من الأزرار بالأعلى...">' +
        '</div>' +
        '<div class="gx-mock-section">' +
          '<label class="gx-mock-opt" style="justify-content:flex-start"><input type="checkbox" id="mstShuffle" checked> خلط ترتيب الاختيارات عشوائيًا</label>' +
        '</div>' +
        '<div class="gx-mock-actions">' +
          '<button type="button" class="btn secondary" data-mst-close="1">إغلاق</button>' +
          '<button type="button" class="btn primary" id="mstStartBtn">ابدأ امتحان أخطائي</button>' +
        '</div>';

      var randomChk = $('mstRandomChk');
      var randomWrap = $('mstRandomWrap');
      var chapsBox = $('mstChaps');
      var lockNote = $('mstLockNote');
      var availTxt = $('mstAvailTxt');
      var countInput = $('mstCountInput');
      var presetsBox = $('mstPresets');
      var startMstBtn = $('mstStartBtn');

      function getSelectedPool() {
        if (randomChk.checked) return data.allMistakes.slice();
        var pool = [];
        chapsBox.querySelectorAll('.mst-chap-chk:checked').forEach(function (chk) {
          var ti = Number(chk.value);
          if (data.byTest[ti]) pool = pool.concat(data.byTest[ti].list);
        });
        return pool;
      }

      function syncPresetHighlight() {
        var curVal = Number(countInput.value);
        var avail = getSelectedPool().length;
        presetsBox.querySelectorAll('.gx-mst-preset').forEach(function (btn) {
          var raw = btn.dataset.n;
          var target = raw === 'all' ? avail : Number(raw);
          btn.disabled = avail <= 0 || (raw !== 'all' && target > avail);
          btn.classList.toggle('is-active', !btn.disabled && curVal > 0 && curVal === target);
        });
      }

      function syncMistakesState() {
        var isRand = randomChk.checked;
        randomWrap.classList.toggle('is-active', isRand);
        chapsBox.classList.toggle('is-locked', isRand);
        chapsBox.setAttribute('aria-disabled', isRand ? 'true' : 'false');
        lockNote.hidden = !isRand;

        chapsBox.querySelectorAll('.mst-chap-chk').forEach(function (chk) {
          if (isRand) {
            chk.disabled = true;
          } else {
            chk.disabled = chk.getAttribute('data-empty') === '1';
          }
        });

        var avail = getSelectedPool().length;
        availTxt.innerHTML = 'المتاح حسب اختيارك: <b>' + avail + '</b> سؤال';
        countInput.max = String(Math.max(1, avail));
        countInput.disabled = avail <= 0;
        if (avail <= 0) {
          countInput.value = '';
        } else if (countInput.value && Number(countInput.value) > avail) {
          countInput.value = String(avail);
        }
        syncPresetHighlight();
      }

      randomChk.addEventListener('change', syncMistakesState);
      chapsBox.addEventListener('change', syncMistakesState);
      countInput.addEventListener('input', syncPresetHighlight);

      presetsBox.addEventListener('click', function (e) {
        var b = e.target.closest('.gx-mst-preset');
        if (!b || b.disabled) return;
        var avail = getSelectedPool().length;
        if (avail <= 0) return;
        var raw = b.dataset.n;
        countInput.value = String(raw === 'all' ? avail : Number(raw));
        syncPresetHighlight();
      });

      mstBody.querySelectorAll('[data-mst-close]').forEach(function (b) {
        b.addEventListener('click', function () { mistakesModal.hidden = true; });
      });

      startMstBtn.addEventListener('click', function () {
        var isRand = randomChk.checked;
        var pool = getSelectedPool();
        if (!isRand && !chapsBox.querySelector('.mst-chap-chk:checked')) {
          toast('اختار شابتر واحد على الأقل أو فعّل الاختيار العشوائي');
          return;
        }
        if (!pool.length) {
          toast('لا توجد أخطاء متاحة في الأقسام المختارة');
          return;
        }
        var rawCount = String(countInput.value || '').trim();
        var wantCount = parseInt(rawCount, 10);
        if (!rawCount || isNaN(wantCount) || wantCount < 1) {
          toast('حدد عدد الأسئلة اللي عايز تمتحن عليها أولاً');
          countInput.focus();
          return;
        }
        if (wantCount > pool.length) {
          toast('عدد الأخطاء المتاحة في اختيارك هو ' + pool.length + ' سؤال فقط');
          countInput.focus();
          return;
        }

        /* Fisher-Yates shuffle pool */
        for (var i = pool.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
        }
        var chosen = pool.slice(0, wantCount).map(function (q, idx) {
          return Object.assign({}, q, { n: idx + 1 });
        });
        var wantShuffle = !!($('mstShuffle') && $('mstShuffle').checked);
        var calcMin = chosen.length * 5;

        customSession = {
          mode: 'mistakes',
          title: 'امتحان من أخطائي' + (isRand ? ' · عشوائي شامل' : ' · أقسام محددة'),
          minutes: calcMin,
          questions: chosen,
          answers: {},
          revealed: {},
          flags: {},
          done: false,
          shuffle: wantShuffle,
          seed: (Date.now() & 0xffffff),
          remainingMs: calcMin * 60000,
          startedAt: Date.now()
        };
        mistakesModal.hidden = true;
        currentFilter = 'all';
        currentSearch = '';
        syncFilterButtons();
        renderNow();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('📝 بدأ امتحان من أخطائك (' + chosen.length + ' سؤال · ' + calcMin + ' دقيقة · التايمر يعمل)');
      });

      syncMistakesState();
    }

    mistakesBtn.addEventListener('click', function () {
      mistakesModal.hidden = false;
      mstBody.innerHTML = '<div class="exam-loading" style="padding:26px 10px;text-align:center">جاري تجميع أخطائك في المادة<span class="ldots"><i>.</i><i>.</i><i>.</i></span></div>';
      collectSubjectMistakes().then(function (data) {
        renderMistakesModal(data);
      }).catch(function () {
        mstBody.innerHTML =
          '<div class="gx-mst-empty"><p class="gx-mst-empty-title">تعذّر تحميل بعض الأقسام</p><p class="gx-mst-empty-sub">تأكد من الاتصال بالإنترنت وحاول مرة تانية.</p></div>' +
          '<div class="gx-mock-actions"><button type="button" class="btn secondary" data-mst-close="1">إغلاق</button></div>';
        mstBody.querySelectorAll('[data-mst-close]').forEach(function (b) {
          b.addEventListener('click', function () { mistakesModal.hidden = true; });
        });
      });
    });
  }

  /* Populate Test Selector & Initial Deep-Link (#t=...) */
  select.innerHTML = '';
  tests.forEach(function (t, i) {
    var o = document.createElement('option');
    o.value = i;
    o.textContent = t.title;
    select.append(o);
  });
  var hashMatch = /^#t=(\d+)$/.exec(location.hash || '');
  if (hashMatch) {
    var wanted = Number(hashMatch[1]);
    if (wanted >= 0 && wanted < tests.length) {
      select.value = String(wanted);
      saveLastSection(wanted);
    }
  } else {
    var savedIdx = findSavedSectionIndex();
    if (savedIdx >= 0 && savedIdx < tests.length) {
      select.value = String(savedIdx);
    }
  }

  setTheme(detectThemeDark());

  select.addEventListener('change', function () {
    pauseTimer(active);
    customSession = null;
    currentFilter = 'all';
    syncFilterButtons();
    saveLastSection(Number(select.value) || 0);
    try {
      if (/^#t=\d+$/.test(location.hash || '')) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch (e) {}
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  var prevP = $('prevPart');
  var nextP = $('nextPart');
  function syncNav() {
    var i = Number(select.value) || 0;
    if (prevP) prevP.disabled = !!customSession || i <= 0;
    if (nextP) nextP.disabled = !!customSession || i >= tests.length - 1;
  }
  if (prevP) prevP.addEventListener('click', function () {
    var i = Number(select.value) || 0;
    if (i > 0) { select.value = String(i - 1); select.dispatchEvent(new Event('change')); }
  });
  if (nextP) nextP.addEventListener('click', function () {
    var i = Number(select.value) || 0;
    if (i < tests.length - 1) { select.value = String(i + 1); select.dispatchEvent(new Event('change')); }
  });
  select.addEventListener('change', syncNav);
  setTimeout(syncNav, 0);

  startBtn.addEventListener('click', startTimer);
  $('submit').addEventListener('click', function () {
    if (done) return;
    var left = activeQuestions().length - answeredCount();
    if (left > 0) {
      askConfirm('Submit with unanswered questions?', 'You still have <b>' + left + '</b> unanswered question' + (left > 1 ? 's' : '') + '. They will count as wrong.', 'Submit anyway')
        .then(function (ok) { if (ok) submit(false); });
    } else {
      submit(false);
    }
  });
  $('clear').addEventListener('click', function () {
    askConfirm('Reset this test?', 'Your answers, score and timer for this test will be cleared.', 'Yes, reset')
      .then(function (ok) { if (ok) { resetTest(); toast('🧹 Test reset'); } });
  });
  if ($('print')) $('print').addEventListener('click', function () {
    if (window.__flushQuestions) window.__flushQuestions();
    window.print();
  });

  var themeBtn = $('themeToggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', function (e) {
      var next = !document.body.classList.contains('dark-mode');
      if (document.startViewTransition && !reduce) {
        var r = e.currentTarget.getBoundingClientRect();
        document.documentElement.style.setProperty('--vx', (r.left + r.width / 2) + 'px');
        document.documentElement.style.setProperty('--vy', (r.top + r.height / 2) + 'px');
        document.startViewTransition(function () { setTheme(next); });
      } else {
        setTheme(next);
      }
    });
  }

  if ($('lightboxClose')) $('lightboxClose').addEventListener('click', closeFigure);
  if (lightbox) lightbox.addEventListener('click', function (e) { if (e.target === lightbox) closeFigure(); });

  /* Answer Mode Switch (Real Exam vs Instant Answer — saved globally across all subjects) */
  var GLOBAL_MODE_KEY = 'gx-answer-mode';
  var savedGlobalMode = safeGet(GLOBAL_MODE_KEY);
  var initialMode = (savedGlobalMode === 'instant' || savedGlobalMode === 'exam')
    ? savedGlobalMode
    : (safeGet(KEY + 'mode') === 'instant' ? 'instant' : 'exam');
  if (!savedGlobalMode && initialMode === 'instant') safeSet(GLOBAL_MODE_KEY, 'instant');
  var instantMode = initialMode === 'instant';
  var modeSw = $('modeSwitch');
  var modeTip = $('modeTip');
  var tipTimer = 0;
  var modeInfo = {
    exam: ['وضع الامتحان الحقيقي', 'بتجاوب على الأسئلة براحتك وتقدر تغيّر إجابتك، والإجابات الصحيحة والشرح مش هتظهر غير بعد ما تسلّم الامتحان.'],
    instant: ['وضع الإجابة الفورية', 'أول ما تختار إجابة بتعرف صح ولا غلط على طول ويظهر لك الشرح، والسؤال بيتقفل بعدها.']
  };
  function showModeTip(m) {
    if (!modeTip) return;
    modeTip.className = 'modetip ' + m;
    modeTip.innerHTML = '<b>' + modeInfo[m][0] + '</b>' + modeInfo[m][1];
    void modeTip.offsetWidth;
    modeTip.classList.add('show');
    clearTimeout(tipTimer);
    tipTimer = setTimeout(function () { modeTip.classList.remove('show'); }, 5000);
  }
  function revealAnswered() {
    if (done) return 0;
    if (window.__flushQuestions) window.__flushQuestions();
    var ans = getAnswers();
    var rv = getRevealed();
    var items = activeQuestions();
    var cards = [].slice.call(quiz.querySelectorAll('.question'));
    var n = 0;
    window.__bulk = true;
    cards.forEach(function (c) {
      var qi = Number(c.dataset.qi);
      var q = items[qi];
      if (!q || rv[qi]) return;
      var v = ans[qi];
      var ready = q.multiAnswer ? (Array.isArray(v) && v.length >= q.answer.length) : (v !== undefined);
      if (!ready) return;
      instantReveal(c, qi, false);
      n++;
    });
    window.__bulk = false;
    return n;
  }
  function applyMode(m, animate) {
    instantMode = m === 'instant';
    if (!modeSw) return;
    modeSw.dataset.mode = m;
    modeSw.querySelectorAll('button').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.dataset.m === m));
    });
    if (animate) { modeSw.classList.remove('bump'); void modeSw.offsetWidth; modeSw.classList.add('bump'); }
  }
  applyMode(instantMode ? 'instant' : 'exam', false);
  if (modeSw) {
    modeSw.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-m]');
      if (!b) return;
      var m = b.dataset.m;
      if (m === (instantMode ? 'instant' : 'exam')) { showModeTip(m); return; }
      applyMode(m, true);
      safeSet(GLOBAL_MODE_KEY, m);
      safeSet(KEY + 'mode', m);
      showModeTip(m);
      if (m === 'instant') {
        var n = revealAnswered();
        toast(n ? ('⚡ تم تصحيح ' + n + ' سؤال اتحل قبل كده') : '⚡ Instant Answer Mode');
      } else {
        toast('📝 Real Exam Mode');
      }
    });
  }
  window.addEventListener('storage', function (e) {
    if (e.key === GLOBAL_MODE_KEY && (e.newValue === 'instant' || e.newValue === 'exam')) {
      applyMode(e.newValue, false);
    }
  });
  document.addEventListener('pointerdown', function (e) {
    if (modeTip && !e.target.closest('.modewrap')) modeTip.classList.remove('show');
  });

  /* Guide Panel */
  (function initGuide() {
    var btn = $('guideBtn'), panel = $('guidePanel'), closeBtn = $('guideClose');
    if (!btn || !panel) return;
    var gKey = KEY + 'guide', gTimer = null;
    if (safeGet(gKey) === '1') btn.classList.remove('pulse');
    function openP() { panel.hidden = false; btn.classList.remove('pulse'); safeSet(gKey, '1'); clearTimeout(gTimer); gTimer = setTimeout(closeP, 30000); }
    function closeP() { panel.hidden = true; clearTimeout(gTimer); gTimer = null; }
    btn.addEventListener('click', function () { if (panel.hidden) openP(); else closeP(); });
    if (closeBtn) closeBtn.addEventListener('click', closeP);
    var gc = $('guideCounts');
    if (gc && tests.length) {
      var tot = tests.reduce(function (s, t) { return s + (t.count || 0); }, 0);
      if (tot > 0) gc.textContent = tests.length + ' أقسام بإجمالي ' + tot + ' سؤال.';
    }
  })();

  /* Generic Modal Wire-up (matNote, vidPanel, allVid) */
  function wireModal(btnId, boxId, closeSel) {
    var open = $(btnId), box = $(boxId);
    if (!open || !box) return;
    function show() { box.hidden = false; var x = box.querySelector('.matnote-x'); if (x) x.focus(); }
    function hide() { box.hidden = true; open.focus(); }
    open.addEventListener('click', show);
    box.querySelectorAll(closeSel).forEach(function (el) { el.addEventListener('click', hide); });
    box.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !box.hidden) hide(); });
  }
  wireModal('matNoteBtn', 'matNote', '[data-matnote-close], #matNoteClose');
  wireModal('vidBtn', 'vidPanel', '[data-vid-close], #vidClose');
  wireModal('allVidBtn', 'allVid', '[data-close]');

  /* Per-Section Videos Modal (Math 1 & English) */
  (function initSecVid() {
    var btn = $('secVidBtn'), panel = $('secVid'), body = $('secVidBody'), closeBtn = $('secVidClose');
    if (!btn || !panel || !body || !CFG.secVidMode) return;
    var map = {}, all = $('allVidBody');
    if (all) {
      Array.prototype.forEach.call(all.querySelectorAll('a.vid-row'), function (a) {
        var t = a.querySelector('.vid-row-t'), sub = a.querySelector('.vid-row-s');
        var name = t ? t.textContent.trim() : '';
        if (!name) return;
        if (CFG.secVidMode === 'math') {
          var m = /^Section\s+([0-9.]+)/.exec(name);
          if (!m) return;
          (map[m[1]] = map[m[1]] || []).push({ href: a.getAttribute('href'), t: name.replace(/^Section\s+[0-9.]+\s*—\s*/, ''), s: sub ? sub.textContent.trim() : '' });
        } else {
          (map[name] = map[name] || []).push({ href: a.getAttribute('href'), t: name, s: sub ? sub.textContent.trim() : '' });
        }
      });
    }
    function fill() {
      var o = select.options[select.selectedIndex];
      var cur = o ? o.textContent.trim() : '';
      var rows = [];
      if (CFG.secVidMode === 'math') {
        var m = /^Chapter\s*([0-9]+)/.exec(cur);
        var k = m ? m[1] : '';
        if (k) {
          Object.keys(map).forEach(function (key) {
            if (key === k || key.indexOf(k + '.') === 0) rows = rows.concat(map[key]);
          });
        }
      } else {
        rows = map[cur] || [];
      }
      if (!rows.length) {
        body.innerHTML = '<p style="margin:0;padding:6px 2px">لا توجد فيديوهات مسجّلة للجزئية دي.</p>';
        return;
      }
      body.innerHTML = rows.map(function (r) {
        return '<a class="vid-row" href="' + esc(r.href) + '" target="_blank" rel="noopener noreferrer"><span class="vid-row-t">' + esc(r.t) + '</span>' + (r.s ? '<span class="vid-row-s">' + esc(r.s) + '</span>' : '') + '</a>';
      }).join('');
    }
    function show() { fill(); panel.hidden = false; if (closeBtn) closeBtn.focus(); }
    function hide() { panel.hidden = true; btn.focus(); }
    btn.addEventListener('click', show);
    if (closeBtn) closeBtn.addEventListener('click', hide);
    var back = panel.querySelector('.matnote-back');
    if (back) back.addEventListener('click', hide);
    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) hide(); });
    select.addEventListener('change', function () { if (!panel.hidden) fill(); });
  })();

  /* Final Exam Countdown (#finalCd) */
  (function initFinalCd() {
    var cd = $('finalCd'), openBtn = $('finalCdOpen'), closeBtn = $('finalCdClose');
    if (!cd) return;
    var deadline = Date.parse(cd.getAttribute('data-deadline') || '');
    if (!deadline || isNaN(deadline)) { cd.hidden = true; return; }
    var cdKey = KEY + 'cd-hidden';
    function setHidden(h) {
      cd.hidden = h;
      if (openBtn) openBtn.hidden = !h;
      safeSet(cdKey, h ? '1' : '0');
    }
    setHidden(safeGet(cdKey) === '1');
    if (closeBtn) closeBtn.addEventListener('click', function () { setHidden(true); });
    if (openBtn) openBtn.addEventListener('click', function () { setHidden(false); });
    var cells = {
      d: cd.querySelector('[data-u="d"]'),
      h: cd.querySelector('[data-u="h"]'),
      m: cd.querySelector('[data-u="m"]'),
      s: cd.querySelector('[data-u="s"]')
    };
    function tickCd() {
      var diff = deadline - Date.now();
      if (diff <= 0) {
        cd.classList.add('is-done');
        var cap = cd.querySelector('.cd-cap');
        if (cap) cap.textContent = 'Exam time — good luck!';
        return;
      }
      var sec = Math.floor(diff / 1000);
      var d = Math.floor(sec / 86400);
      var h = Math.floor((sec % 86400) / 3600);
      var m = Math.floor((sec % 3600) / 60);
      var s = sec % 60;
      if (cells.d) cells.d.textContent = String(d).padStart(2, '0');
      if (cells.h) cells.h.textContent = String(h).padStart(2, '0');
      if (cells.m) cells.m.textContent = String(m).padStart(2, '0');
      if (cells.s) cells.s.textContent = String(s).padStart(2, '0');
    }
    tickCd();
    setInterval(tickCd, 1000);
  })();

  /* Header Ribbon Split */
  (function initRibbonSplit() {
    var wrap = document.querySelector('.hdr-ribbon-wrap');
    if (!wrap) return;
    var split = wrap.querySelector('.hdr-split');
    if (!split) return;
    var open = false, autoTimer = 0, leaveTimer = 0, lastPress = 0;
    function apply(v) { open = v; wrap.classList.toggle('is-split', v); split.setAttribute('aria-hidden', v ? 'false' : 'true'); }
    function armAuto() { clearTimeout(autoTimer); autoTimer = setTimeout(function () { apply(false); }, 5000); }
    function openSplit(touch) { clearTimeout(leaveTimer); apply(true); clearTimeout(autoTimer); if (touch) armAuto(); }
    function closeSplit() { clearTimeout(autoTimer); clearTimeout(leaveTimer); apply(false); }
    wrap.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') { clearTimeout(leaveTimer); openSplit(false); } });
    wrap.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') { clearTimeout(leaveTimer); leaveTimer = setTimeout(closeSplit, 140); } });
    wrap.addEventListener('pointerdown', function (e) { lastPress = Date.now(); if (open && e.pointerType !== 'mouse') armAuto(); }, true);
    wrap.addEventListener('click', function (e) {
      if (Date.now() - lastPress > 700) return;
      if (e.target.closest && e.target.closest('.hdr-split-half')) { closeSplit(); return; }
      var touch = typeof e.pointerType === 'string' ? e.pointerType !== 'mouse' : true;
      if (open && touch) closeSplit(); else openSplit(touch);
    });
    document.addEventListener('pointerdown', function (e) { if (open && !wrap.contains(e.target)) closeSplit(); }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (open) closeSplit();
        if (!navModal.hidden) navModal.hidden = true;
        if (!mockModal.hidden) mockModal.hidden = true;
        if (!mistakesModal.hidden) mistakesModal.hidden = true;
        closeFigure();
      }
    });
  })();

  /* Back to Top + Service Worker registration */
  var toTop = $('toTop');
  if (toTop) {
    toTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, left: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(function () {});
    });
  }

  /* Lightweight Desktop-Only Background Particles (disabled on mobile, reduced-motion, or saveData!) */
  (function initParticles() {
    var saveData = navigator.connection && navigator.connection.saveData;
    if (reduce || saveData || window.innerWidth < 900) return;
    var cv = document.createElement('canvas');
    cv.className = 'fx-bg';
    cv.setAttribute('aria-hidden', 'true');
    document.body.prepend(cv);
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    var W = 0, H = 0, P = [], run = true, lastPaint = 0, lastScroll = 0;
    function size() {
      var d = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth; H = window.innerHeight;
      cv.width = W * d; cv.height = H * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      var n = Math.min(18, Math.round((W * H) / 70000));
      while (P.length < n) P.push({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25, r: 1.2 + Math.random() * 1.4 });
      P.length = n;
    }
    window.addEventListener('scroll', function () { lastScroll = performance.now(); }, { passive: true });
    window.addEventListener('resize', function () {
      if (window.innerWidth < 900) { run = false; ctx.clearRect(0, 0, W, H); return; }
      size();
    }, { passive: true });
    document.addEventListener('visibilitychange', function () {
      run = !document.hidden && window.innerWidth >= 900;
      if (run) requestAnimationFrame(frame);
    });
    function frame(now) {
      if (!run) return;
      if (now - lastScroll < 250 || now - lastPaint < 50) { requestAnimationFrame(frame); return; }
      lastPaint = now;
      ctx.clearRect(0, 0, W, H);
      var c = document.body.classList.contains('dark-mode') ? '134,170,255' : '35,89,196';
      for (var i = 0; i < P.length; i++) {
        var p = P[i];
        p.x += p.vx; p.y += p.vy;
        if (p.x < -10) p.x = W + 10; else if (p.x > W + 10) p.x = -10;
        if (p.y < -10) p.y = H + 10; else if (p.y > H + 10) p.y = -10;
        ctx.fillStyle = 'rgba(' + c + ',.28)';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
      }
      requestAnimationFrame(frame);
    }
    size();
    requestAnimationFrame(frame);
  })();

  /* Initial Render */
  render();
})();
