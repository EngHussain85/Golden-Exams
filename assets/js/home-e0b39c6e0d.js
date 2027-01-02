/* Golden Exams — Home Script (Progress Dashboard, Light/Dark Theme, PWA, Analytics) */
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

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function readJson(k, def) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } }

  /* Record first-visit release BEFORE theme initialization writes gx-theme */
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

  /* 2) Unified Light/Dark Theme (gx-theme, synced across all pages) */
  var LEGACY_DARK_KEYS = ['el-dc-v1-dark', 'ob-chapters-v1-dark', 'math1-bank-v1-dark', 'eng-bank-v1-dark', 'dr-bank-v1-dark', 'it-bank-v1-dark', 'phys-bank-v1-dark'];
  function detectInitialTheme() {
    var saved = safeGet('gx-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    for (var i = 0; i < LEGACY_DARK_KEYS.length; i++) {
      var v = safeGet(LEGACY_DARK_KEYS[i]);
      if (v === '0') return 'light';
      if (v === '1') return 'dark';
    }
    return 'dark';
  }
  function applyHomeTheme(mode) {
    var isLight = mode === 'light';
    document.documentElement.classList.toggle('light-mode', isLight);
    document.body.classList.toggle('light-mode', isLight);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#f1f5f9' : '#0F172A');
    var btn = document.getElementById('homeThemeToggle');
    if (btn) {
      btn.setAttribute('aria-pressed', String(isLight));
      btn.innerHTML = isLight
        ? '<span aria-hidden="true">☾</span><span>Dark</span>'
        : '<span aria-hidden="true">☀</span><span>Light</span>';
    }
    safeSet('gx-theme', isLight ? 'light' : 'dark');
  }
  var themeBtn = document.getElementById('homeThemeToggle');
  applyHomeTheme(detectInitialTheme());
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = document.documentElement.classList.contains('light-mode') ? 'dark' : 'light';
      if (document.startViewTransition && !reduced) {
        document.startViewTransition(function () { applyHomeTheme(next); });
      } else {
        applyHomeTheme(next);
      }
    });
  }

  /* 3) Student Progress Dashboard (#4) */
  var SUBJECTS = [
    {
      route: 'behaviors', href: '/behaviors', name: 'Organizational Behavior', keyPrefix: 'ob-chapters-v1-',
      kids: ['ch1', 'ch2', 'ch3', 'ch4', 'ch5', 'mid1', 'mid2', 'f1', 'f2']
    },
    {
      route: 'electronics', href: '/electronics', name: 'Electronics', keyPrefix: 'el-dc-v1-',
      kids: ['exam-1-chapter-1', 'exam-2-chapter-2', 'exam-3-chapter-3', 'midterm-1', 'midterm-2', 'chapter-4', 'chapter-5', 'chapter-6', 'chapter-7', 'final-1', 'final-2']
    },
    {
      route: 'english', href: '/english', name: 'English 1', keyPrefix: 'eng-bank-v1-',
      kids: ['eng-1', 'eng-2', 'eng-3', 'eng-4', 'eng-5', 'eng-6', 'eng-7', 'eng-8', 'eng-9']
    },
    {
      route: 'math', href: '/math1', progKey: 'math1', name: 'Math 1', keyPrefix: 'math1-bank-v1-',
      kids: ['math-ch3', 'math-ch4', 'math-ch5', 'math-ch7', 'math-ch8', 'math-ch9', 'math-final-2026-ahliya', 'math-final-2022-ahliya', 'math-final-2022', 'math-final-2021']
    },
    {
      route: 'drawing', href: '/drawing', name: 'الرسم باليد', keyPrefix: 'dr-bank-v1-',
      kids: ['drawing-tf-2026', 'drawing-mcq-2026']
    },
    {
      route: 'it', href: '/it', name: 'IT', keyPrefix: 'it-bank-v1-',
      kids: ['it-lec-1-3', 'it-lec-4-6-8', 'it-final-2021', 'it-final-2022', 'it-final-2023']
    },
    {
      route: 'physics', href: '/physics', name: 'Physics 1', keyPrefix: 'phys-bank-v1-',
      kids: ['phys-ch1', 'phys-ch2', 'phys-ch3', 'phys-mid-2026-cs', 'phys-mid-2025', 'phys-mid-2024', 'phys-ch4', 'phys-ch5', 'phys-heat-ch1', 'phys-heat-ch2', 'phys-final-2026-eng', 'phys-final-fci', 'phys-final-general', 'phys-final-2021-fci']
    }
  ];

  function renderProgressDashboard() {
    var store = readJson('gx-progress-v1', {});
    var subjectsStore = store.subjects || {};
    var fallbackLast = null;

    SUBJECTS.forEach(function (subj) {
      var card = document.querySelector('.card.is-open[data-route="' + subj.route + '"]');
      if (!card) return;
      var totalTests = subj.kids.length;
      var submitted = 0;
      var answeredQ = 0;
      var firstActiveIdx = -1;

      subj.kids.forEach(function (kid, idx) {
        if (safeGet(subj.keyPrefix + 'submitted-' + kid) === '1') {
          submitted++;
          if (firstActiveIdx === -1) firstActiveIdx = idx;
        }
        var ans = readJson(subj.keyPrefix + 'answers-' + kid, null);
        if (ans && typeof ans === 'object') {
          var cnt = Object.keys(ans).filter(function (k) {
            var v = ans[k];
            return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null;
          }).length;
          if (cnt > 0) {
            answeredQ += cnt;
            if (firstActiveIdx === -1) firstActiveIdx = idx;
          }
        }
      });

      var rec = subjectsStore[subj.progKey || subj.route] || null;
      var avgPct = null;
      if (rec && rec.bestScores) {
        var scores = Object.keys(rec.bestScores).map(function (k) { return rec.bestScores[k]; })
          .filter(function (s) { return s && s.total > 0; });
        if (scores.length) {
          var sumPct = scores.reduce(function (acc, s) { return acc + (s.points / s.total) * 100; }, 0);
          avgPct = Math.round(sumPct / scores.length);
        }
      }

      if (submitted > 0 || answeredQ > 0) {
        if (!fallbackLast) {
          fallbackLast = {
            href: subj.href + (firstActiveIdx >= 0 ? '#t=' + firstActiveIdx : ''),
            subjectName: subj.name,
            testTitle: submitted > 0 ? (submitted + ' / ' + totalTests + ' اختبارات مكتملة') : (answeredQ + ' سؤال تم حله')
          };
        }
        var pct = Math.min(100, Math.round((submitted / totalTests) * 100));
        var barW = pct > 0 ? pct : Math.min(28, Math.max(8, Math.round(answeredQ / 3)));
        var txt = submitted + '/' + totalTests + ' done' + (avgPct !== null ? ' · Avg ' + avgPct + '%' : (answeredQ > 0 ? ' · ' + answeredQ + ' Qs' : ''));
        var wrap = document.createElement('div');
        wrap.className = 'card-prog';
        wrap.innerHTML = '<span class="card-prog-bar" aria-hidden="true"><i style="width:' + barW + '%"></i></span><span class="card-prog-txt">' + txt + '</span>';
        card.appendChild(wrap);
      }
    });

    var cont = document.getElementById('continueCard');
    var contTitle = document.getElementById('continueTitle');
    var last = store.last || fallbackLast;
    if (cont && contTitle && last && last.href) {
      cont.href = last.href;
      contTitle.textContent = last.subjectName + (last.testTitle ? ' — ' + last.testTitle : '');
      cont.hidden = false;
    }
  }
  renderProgressDashboard();

  /* 4) Locked Subject Toast */
  var toastEl = document.getElementById('toast');
  var toastTimer = 0;
  function showToast() {
    if (!toastEl) return;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, 3800);
  }
  Array.prototype.forEach.call(document.querySelectorAll('button.card.is-locked'), function (btn) {
    btn.addEventListener('click', showToast);
  });

  /* 5) Hero Typing Reveal */
  function typeReveal(el, caret, speed) {
    var box = el.getBoundingClientRect();
    var host = el.parentNode.getBoundingClientRect();
    var range = document.createRange();
    var edges = [];
    var nodes = [];
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var tn;
    while ((tn = walker.nextNode())) { if (tn.nodeValue.length) nodes.push(tn); }
    for (var j = 0; j < nodes.length; j++) {
      tn = nodes[j];
      for (var i = 0; i < tn.nodeValue.length; i++) {
        range.setStart(tn, i);
        range.setEnd(tn, i + 1);
        edges.push(range.getBoundingClientRect());
      }
    }
    var n = edges.length;
    if (!n) { el.classList.remove('typing'); return; }
    var top0 = edges[0].top;
    for (var m = 1; m < n; m++) {
      if (Math.abs(edges[m].top - top0) > 2) { el.classList.remove('typing'); return; }
    }
    el.classList.add('typing');
    if (caret) caret.classList.add('on');
    var k = 0;
    function apply(idx) {
      var r = edges[idx];
      var ltr = el.getAttribute('dir') === 'ltr';
      el.style.setProperty('--reveal', (ltr ? (r.right - box.left) : (box.right - r.left)) + 'px');
      if (caret) {
        caret.style.left = (r.left - host.left) + 'px';
        caret.style.top = (box.top - host.top) + 'px';
        caret.style.height = box.height + 'px';
      }
    }
    apply(0);
    var t = setInterval(function () {
      if (k >= n - 1) {
        clearInterval(t);
        el.classList.remove('typing');
        el.style.removeProperty('--reveal');
        if (caret) caret.classList.add('done');
        return;
      }
      k++;
      apply(k);
    }, speed);
  }

  var h1 = document.getElementById('heroTitle');
  var hc = document.getElementById('heroCaret');
  if (h1) h1.innerHTML = '<span class="h-gold">Golden</span><span class="h-white"> Exams</span>';
  if (!reduced && h1) {
    h1.classList.add('typing');
    var started = false;
    function begin() { if (started) return; started = true; typeReveal(h1, hc, 48); }
    var guard = setTimeout(function () {
      if (!started) { started = true; h1.classList.remove('typing'); h1.style.removeProperty('--reveal'); }
    }, 1200);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { clearTimeout(guard); begin(); });
    } else {
      clearTimeout(guard);
      begin();
    }
  }

  /* 6) Badge Flip & Badge Split */
  (function initBadgeFlip() {
    var el = document.getElementById('badgeFlip');
    if (!el || reduced) return;
    var back = false;
    var timer = setTimeout(function step() {
      back = !back;
      el.classList.toggle('is-back', back);
      timer = setTimeout(step, back ? 5000 : 2200);
    }, 2200);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) clearTimeout(timer);
    });
  })();

  (function initBadgeSplit() {
    var wrap = document.querySelector('.hero-badge');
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
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) closeSplit(); });
  })();

  /* 7) Footer Fit */
  (function initFooterFit() {
    var lines = [].slice.call(document.querySelectorAll('.site-foot .fit'));
    if (!lines.length) return;
    var rg = document.createRange();
    function fit() {
      for (var i = 0; i < lines.length; i++) {
        var el = lines[i];
        if (!el.clientWidth) continue;
        el.style.fontSize = '';
        var avail = el.clientWidth - 4;
        var size = parseFloat(getComputedStyle(el).fontSize) || 12;
        var guard = 0;
        while (guard < 80) {
          rg.selectNodeContents(el);
          if (rg.getBoundingClientRect().width <= avail || size <= 7) break;
          size -= 0.25;
          el.style.fontSize = size.toFixed(2) + 'px';
          guard++;
        }
      }
    }
    fit();
    window.addEventListener('resize', fit);
    window.addEventListener('load', fit);
  })();

  /* 8) PWA Install & Service Worker */
  (function initPWA() {
    var btn = document.getElementById('installBtn');
    var promptEvent = null;
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    if (standalone && btn) btn.hidden = true;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      promptEvent = e;
      if (btn && !standalone) btn.hidden = false;
    });
    if (btn) {
      btn.addEventListener('click', function () {
        if (!promptEvent) return;
        promptEvent.prompt();
        promptEvent.userChoice.then(function () { promptEvent = null; btn.hidden = true; }).catch(function () { promptEvent = null; btn.hidden = true; });
      });
    }
    window.addEventListener('appinstalled', function () { promptEvent = null; if (btn) btn.hidden = true; });
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(function (reg) {
          reg.update();
        }).catch(function () {});
      });
    }
  })();

  /* 9) Back to top */
  var toTop = document.getElementById('toTop');
  if (toTop) {
    toTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, left: 0, behavior: reduced ? 'auto' : 'smooth' });
    });
  }
})();
