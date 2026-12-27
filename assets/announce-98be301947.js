/* Golden Exams — Global One-Time Stacked Announcements (5s Lock, Cross-Page Persistence) */
(function () {
  'use strict';

  var MSG_1_KEY = 'gx-ann-v1-msg1';
  var MSG_2_KEY = 'gx-ann-v1-msg2';
  var MSG_3_KEY = 'gx-ann-v1-msg3';
  var FIRST_REL_KEY = 'gx-first-rel';
  var FIRST_VISIT_KEY = 'gx-first-visit';
  var CURRENT_REL = 2;
  var LOCK_SECONDS = 5;

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* Ensure first-visit release marker exists (fallback if <head> inline script did not run) */
  (function ensureFirstRel() {
    try {
      if (!localStorage.getItem(FIRST_REL_KEY)) {
        var hadPrior = false;
        var re = /^(gx-|el-dc-v1-|ob-chapters-v1-|math1-bank-v1-|eng-bank-v1-|dr-bank-v1-)/;
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k !== FIRST_REL_KEY && k !== FIRST_VISIT_KEY && re.test(k)) {
            hadPrior = true;
            break;
          }
        }
        localStorage.setItem(FIRST_REL_KEY, hadPrior ? '1' : String(CURRENT_REL));
        if (!localStorage.getItem(FIRST_VISIT_KEY)) {
          localStorage.setItem(FIRST_VISIT_KEY, hadPrior ? '1' : String(Date.now()));
        }
      }
    } catch (e) {}
  })();

  var firstRel = Number(safeGet(FIRST_REL_KEY)) || CURRENT_REL;
  var openedBeforeUpdate = firstRel > 0 && firstRel < CURRENT_REL;

  var show1 = safeGet(MSG_1_KEY) !== '1';
  var show2 = openedBeforeUpdate && safeGet(MSG_2_KEY) !== '1';
  var show3 = openedBeforeUpdate && safeGet(MSG_3_KEY) !== '1';
  if (!show1 && !show2 && !show3) return;

  function mount() {
    if (document.getElementById('gxAnnStack')) return;

    /* Inject scoped styles once (supports both Dark Mode and html.light-mode across all 6 pages) */
    if (!document.getElementById('gxAnnStyle')) {
      var st = document.createElement('style');
      st.id = 'gxAnnStyle';
      st.textContent =
        '.gx-ann-stack{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:9950;' +
          'width:min(556px,calc(100vw - 24px));max-height:calc(100dvh - 28px);overflow-y:auto;' +
          'display:flex;flex-direction:column;gap:12px;padding:2px;pointer-events:none;' +
          'font-family:"Cairo","Tajawal","Segoe UI",Tahoma,Arial,sans-serif;direction:rtl;text-align:right;' +
          'scrollbar-width:thin}' +
        '.gx-ann-card{pointer-events:auto;position:relative;overflow:hidden;border-radius:18px;padding:15px 17px 16px;' +
          'background:linear-gradient(155deg,rgba(15,23,42,.97),rgba(10,18,34,.97));' +
          'border:1px solid rgba(251,191,36,.42);color:#f1f5f9;' +
          'box-shadow:0 24px 52px -18px rgba(2,6,23,.95),0 0 0 1px rgba(255,255,255,.05);' +
          '-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3);' +
          'transition:opacity .26s ease,transform .26s ease,max-height .28s ease,padding .26s ease,margin .26s ease,border-width .26s ease;' +
          'animation:gxAnnIn .28s ease-out both}' +
        '.gx-ann-card.gx-ann-2{border-color:rgba(167,139,250,.48);animation-delay:.07s}' +
        '.gx-ann-card.gx-ann-3{border-color:rgba(56,189,248,.52);animation-delay:.12s}' +
        '.gx-ann-card.is-closing{opacity:0;transform:translateY(-10px) scale(.98);max-height:0!important;' +
          'padding-top:0!important;padding-bottom:0!important;margin:0!important;border-width:0!important}' +
        '@keyframes gxAnnIn{from{opacity:0;transform:translateY(-12px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}' +
        '.gx-ann-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;' +
          'padding-bottom:9px;border-bottom:1px solid rgba(148,163,184,.18)}' +
        '.gx-ann-badge{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;' +
          'color:#fbbf24;letter-spacing:-.01em}' +
        '.gx-ann-2 .gx-ann-badge{color:#c4b5fd}' +
        '.gx-ann-3 .gx-ann-badge{color:#7dd3fc}' +
        '.gx-ann-close{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 12px;' +
          'border-radius:999px;border:1px solid rgba(148,163,184,.32);background:rgba(30,41,59,.85);color:#cbd5e1;' +
          'font:700 12px/1 "Cairo","Tajawal","Segoe UI",sans-serif;cursor:not-allowed;white-space:nowrap;' +
          'transition:background .16s,border-color .16s,color .16s,transform .14s;appearance:none;-webkit-appearance:none}' +
        '.gx-ann-close .gx-ann-sec{display:inline-block;min-width:1.1em;text-align:center;font-weight:900;' +
          'font-variant-numeric:tabular-nums;color:#fbbf24}' +
        '.gx-ann-2 .gx-ann-close .gx-ann-sec{color:#c4b5fd}' +
        '.gx-ann-3 .gx-ann-close .gx-ann-sec{color:#7dd3fc}' +
        '.gx-ann-close.is-ready{cursor:pointer;background:rgba(56,189,248,.16);border-color:rgba(125,211,252,.55);color:#f8fafc}' +
        '.gx-ann-close.is-ready:hover{background:rgba(56,189,248,.28);border-color:#38bdf8;transform:translateY(-1px)}' +
        '.gx-ann-close .gx-ann-x{font-size:13px;line-height:1}' +
        '.gx-ann-body{display:flex;flex-direction:column;gap:8px;font-size:14.5px;line-height:1.82;color:#e2e8f0;font-weight:500}' +
        '.gx-ann-body p{margin:0;word-break:break-word}' +
        '.gx-ann-lead{font-size:15.5px;font-weight:800;color:#fff}' +
        '.gx-ann-sign{font-weight:700;color:#fde68a}' +
        '.gx-ann-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:12px}' +
        '.gx-ann-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:8px 12px;' +
          'border-radius:11px;font:800 13px/1.2 "Cairo","Tajawal","Segoe UI",sans-serif;text-decoration:none;' +
          'white-space:nowrap;transition:transform .15s,filter .15s,border-color .15s,background .15s}' +
        '.gx-ann-btn svg{width:17px;height:17px;flex:0 0 auto;display:block}' +
        '.gx-ann-btn:hover{transform:translateY(-1px)}' +
        '.gx-ann-btn-sarhny{background:linear-gradient(135deg,#7c3aed,#a855f7);color:#fff;border:1px solid rgba(216,180,254,.55);' +
          'box-shadow:0 10px 22px -12px rgba(139,92,246,.85)}' +
        '.gx-ann-btn-sarhny:hover{filter:brightness(1.07)}' +
        '.gx-ann-btn-tg{background:rgba(14,165,233,.16);color:#e0f2fe;border:1px solid rgba(56,189,248,.48)}' +
        '.gx-ann-btn-tg:hover{background:rgba(14,165,233,.26);border-color:#38bdf8;color:#fff}' +
        '.gx-ann-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(148,163,184,.16);overflow:hidden}' +
        '.gx-ann-bar i{display:block;height:100%;width:100%;transform-origin:right center;' +
          'background:linear-gradient(90deg,#38bdf8,#fbbf24);animation:gxAnnBar ' + LOCK_SECONDS + 's linear forwards}' +
        '.gx-ann-2 .gx-ann-bar i{background:linear-gradient(90deg,#38bdf8,#a855f7)}' +
        '.gx-ann-3 .gx-ann-bar i{background:linear-gradient(90deg,#22d3ee,#3b82f6)}' +
        '@keyframes gxAnnBar{from{transform:scaleX(1)}to{transform:scaleX(0)}}' +
        'html.light-mode .gx-ann-card{background:rgba(255,255,255,.97);color:#0f172a;border-color:rgba(217,119,6,.42);' +
          'box-shadow:0 22px 48px -18px rgba(15,23,42,.32),0 0 0 1px rgba(15,23,42,.04)}' +
        'html.light-mode .gx-ann-card.gx-ann-2{border-color:rgba(124,58,237,.38)}' +
        'html.light-mode .gx-ann-card.gx-ann-3{border-color:rgba(2,132,199,.42)}' +
        'html.light-mode .gx-ann-head{border-bottom-color:#e2e8f0}' +
        'html.light-mode .gx-ann-badge{color:#b45309}' +
        'html.light-mode .gx-ann-2 .gx-ann-badge{color:#6d28d9}' +
        'html.light-mode .gx-ann-3 .gx-ann-badge{color:#0369a1}' +
        'html.light-mode .gx-ann-close{background:#f1f5f9;border-color:#cbd5e1;color:#475569}' +
        'html.light-mode .gx-ann-close .gx-ann-sec{color:#b45309}' +
        'html.light-mode .gx-ann-2 .gx-ann-close .gx-ann-sec{color:#6d28d9}' +
        'html.light-mode .gx-ann-3 .gx-ann-close .gx-ann-sec{color:#0369a1}' +
        'html.light-mode .gx-ann-close.is-ready{background:#e0f2fe;border-color:#0284c7;color:#0369a1}' +
        'html.light-mode .gx-ann-close.is-ready:hover{background:#bae6fd;color:#0f172a}' +
        'html.light-mode .gx-ann-body{color:#334155}' +
        'html.light-mode .gx-ann-lead{color:#0f172a}' +
        'html.light-mode .gx-ann-sign{color:#b45309}' +
        'html.light-mode .gx-ann-btn-tg{background:#eff6ff;color:#0369a1;border-color:#93c5fd}' +
        'html.light-mode .gx-ann-btn-tg:hover{background:#dbeafe;border-color:#0284c7;color:#0f172a}' +
        'html.light-mode .gx-ann-bar{background:#e2e8f0}' +
        '@media(max-width:600px){' +
          '.gx-ann-stack{top:10px;width:calc(100vw - 20px);max-height:calc(100dvh - 20px);gap:10px}' +
          '.gx-ann-card{border-radius:15px;padding:13px 14px 14px}' +
          '.gx-ann-head{margin-bottom:8px;padding-bottom:8px}' +
          '.gx-ann-badge{font-size:12px}' +
          '.gx-ann-close{min-height:30px;padding:0 10px;font-size:11.5px}' +
          '.gx-ann-body{gap:6px;font-size:13.5px;line-height:1.75}' +
          '.gx-ann-lead{font-size:14.5px}' +
          '.gx-ann-actions{gap:7px;margin-top:10px}' +
          '.gx-ann-btn{min-height:38px;padding:7px 10px;font-size:12.5px}' +
        '}' +
        '@media(max-width:360px){.gx-ann-actions{grid-template-columns:1fr}}' +
        '@media print{.gx-ann-stack{display:none!important}}';
      document.head.appendChild(st);
    }

    var stack = document.createElement('aside');
    stack.id = 'gxAnnStack';
    stack.className = 'gx-ann-stack';
    stack.setAttribute('dir', 'rtl');
    stack.setAttribute('lang', 'ar');
    stack.setAttribute('role', 'region');
    stack.setAttribute('aria-label', 'إشعارات هامة من م. حسين');

    function createCard(opts) {
      var card = document.createElement('section');
      card.className = 'gx-ann-card ' + opts.extraClass;
      card.setAttribute('aria-label', opts.ariaLabel);

      var head = document.createElement('div');
      head.className = 'gx-ann-head';

      var badge = document.createElement('span');
      badge.className = 'gx-ann-badge';
      badge.textContent = opts.badge;

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gx-ann-close';
      btn.disabled = true;
      btn.setAttribute('aria-label', 'انتظر ' + LOCK_SECONDS + ' ثوانٍ لإغلاق الإشعار');
      btn.innerHTML = '<span>إغلاق بعد</span><b class="gx-ann-sec">' + LOCK_SECONDS + '</b><span>ث</span>';

      head.append(badge, btn);

      var body = document.createElement('div');
      body.className = 'gx-ann-body';
      body.innerHTML = opts.bodyHtml;

      var bar = document.createElement('div');
      bar.className = 'gx-ann-bar';
      bar.setAttribute('aria-hidden', 'true');
      bar.innerHTML = '<i></i>';

      card.append(head, body, bar);

      var left = LOCK_SECONDS;
      var iv = setInterval(function () {
        left--;
        if (left > 0) {
          var secEl = btn.querySelector('.gx-ann-sec');
          if (secEl) secEl.textContent = String(left);
          btn.setAttribute('aria-label', 'انتظر ' + left + ' ثوانٍ لإغلاق الإشعار');
        } else {
          clearInterval(iv);
          btn.disabled = false;
          btn.classList.add('is-ready');
          btn.setAttribute('aria-label', 'إغلاق الإشعار نهائيًا');
          btn.innerHTML = '<span>إغلاق</span><span class="gx-ann-x" aria-hidden="true">✕</span>';
          bar.style.display = 'none';
        }
      }, 1000);

      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        clearInterval(iv);
        safeSet(opts.storageKey, '1');
        card.style.maxHeight = card.offsetHeight + 'px';
        void card.offsetHeight;
        card.classList.add('is-closing');
        setTimeout(function () {
          card.remove();
          if (!stack.querySelector('.gx-ann-card')) stack.remove();
        }, 280);
      });

      return card;
    }

    if (show1) {
      stack.appendChild(createCard({
        storageKey: MSG_1_KEY,
        extraClass: 'gx-ann-1',
        badge: 'ثواني من وقتك 🤍',
        ariaLabel: 'رسالة دعاء من م. حسين',
        bodyHtml:
          '<p>بما إنك بتذاكر من مشروعي، يا ريت تدعيلي إن ربنا يسهّل عليا امتحاناتي ويحفظلي أهلي.</p>' +
          '<p>حقيقي المشاريع دي أخدت مني وقت ومجهود كبير، وكانت دايمًا أولوية عندي عشان أقدر أفيد غيري، فكل اللي بتمناه إني أنول دعوة طيبة منك وتذكرني بالخير دايمًا ❤️</p>' +
          '<p class="gx-ann-sign">بالتوفيق يا هندسة، وربنا ييسرلك أمورك</p>' +
          '<p class="gx-ann-sign">ولو احتجت أي حاجة أنا موجود في أي وقت إن شاء الله ❤️❤️</p>'
      }));
    }

    if (show2) {
      stack.appendChild(createCard({
        storageKey: MSG_2_KEY,
        extraClass: 'gx-ann-2',
        badge: 'رأيك في آخر تحديث للمنصة؟',
        ariaLabel: 'رسالة طلب رأيك في التحديث والمنصة',
        bodyHtml:
          '<p>أتمنى يكون آخر أبديت خلى المنصة أخف وأسرع، وأضاف مزايا تساعدك في استخدامها ومذاكرتك.</p>' +
          '<p>ولو عندك أي اقتراح تاني تقدر تبلغني بيه عشان نوصلها لأحسن شكل ممكن لدفعتنا وللدفعات الجاية.</p>' +
          '<div class="gx-ann-actions">' +
            '<a class="gx-ann-btn gx-ann-btn-sarhny" href="https://sarhny.com/en/hussain_spider" target="_blank" rel="noopener noreferrer">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/></svg>' +
              '<span>رسالة مجهولة</span>' +
            '</a>' +
            '<a class="gx-ann-btn gx-ann-btn-tg" href="https://t.me/EngHussain85" target="_blank" rel="noopener noreferrer">' +
              '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.6 4.3 18.4 20c-.24 1.1-.87 1.37-1.76.85l-4.87-3.59-2.35 2.26c-.26.26-.48.48-.98.48l.35-4.96 9.02-8.15c.39-.35-.08-.55-.61-.2L6.05 13.7l-4.77-1.5c-1.04-.33-1.06-1.04.22-1.54L20.16 3.3c.86-.32 1.61.2 1.44 1Z"/></svg>' +
              '<span>تواصل تليجرام</span>' +
            '</a>' +
          '</div>'
      }));
    }

    if (show3) {
      stack.appendChild(createCard({
        storageKey: MSG_3_KEY,
        extraClass: 'gx-ann-3',
        badge: 'إضافة جديدة مهمة',
        ariaLabel: 'إضافة جديدة مهمة: امتحان من أخطائي',
        bodyHtml:
          '<p>دلوقتي بقا متاح تعمل امتحان يجمع الأسئلة اللي أنت غلطت فيها بس ♡.</p>'
      }));
    }

    document.body.appendChild(stack);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
