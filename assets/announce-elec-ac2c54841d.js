/* Golden Exams — Electronics One-Time Announcements (v2)
   - Msg 1 & Msg 2: no title, no timer (close immediately)
   - Msg 3: appears automatically once BOTH Msg 1 & Msg 2 are closed;
            has title + 5s close timer + "حسين محمد" signature */
(function () {
  'use strict';

  var KEY_1 = 'gx-elec-ann-v2-m1';
  var KEY_2 = 'gx-elec-ann-v2-m2';
  var KEY_3 = 'gx-elec-ann-v2-m3';
  var LOCK_SECONDS = 5;
  var FALLBACK_DEADLINE = '2026-12-29T11:15:00+02:00';

  function getDeadlineMs() {
    var el = document.getElementById('finalCd');
    var raw = (el && el.getAttribute('data-deadline')) || FALLBACK_DEADLINE;
    var ms = Date.parse(raw);
    return isNaN(ms) ? Date.parse(FALLBACK_DEADLINE) : ms;
  }

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  if (Date.now() >= getDeadlineMs()) return;

  var closed1 = safeGet(KEY_1) === '1';
  var closed2 = safeGet(KEY_2) === '1';
  var closed3 = safeGet(KEY_3) === '1';

  if (closed1 && closed2 && closed3) return;

  function injectStyles() {
    if (document.getElementById('gxAnnStyle')) return;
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
      '.gx-ann-card.gx-ann-3{border-color:rgba(56,189,248,.52);animation-delay:.04s}' +
      '.gx-ann-card.is-closing{opacity:0;transform:translateY(-10px) scale(.98);max-height:0!important;' +
        'padding-top:0!important;padding-bottom:0!important;margin:0!important;border-width:0!important}' +
      '@keyframes gxAnnIn{from{opacity:0;transform:translateY(-12px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}' +
      '.gx-ann-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;' +
        'padding-bottom:9px;border-bottom:1px solid rgba(148,163,184,.18)}' +
      '.gx-ann-head.no-title{justify-content:flex-end;margin-bottom:6px;padding-bottom:0;border-bottom:none}' +
      '.gx-ann-badge{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:800;' +
        'color:#7dd3fc;letter-spacing:-.01em}' +
      '.gx-ann-close{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 12px;' +
        'border-radius:999px;border:1px solid rgba(148,163,184,.32);background:rgba(30,41,59,.85);color:#cbd5e1;' +
        'font:700 12px/1 "Cairo","Tajawal","Segoe UI",sans-serif;cursor:not-allowed;white-space:nowrap;' +
        'transition:background .16s,border-color .16s,color .16s,transform .14s;appearance:none;-webkit-appearance:none}' +
      '.gx-ann-close .gx-ann-sec{display:inline-block;min-width:1.1em;text-align:center;font-weight:900;' +
        'font-variant-numeric:tabular-nums;color:#7dd3fc}' +
      '.gx-ann-close.is-ready{cursor:pointer;background:rgba(56,189,248,.16);border-color:rgba(125,211,252,.55);color:#f8fafc}' +
      '.gx-ann-close.is-ready:hover{background:rgba(56,189,248,.28);border-color:#38bdf8;transform:translateY(-1px)}' +
      '.gx-ann-close .gx-ann-x{font-size:13px;line-height:1}' +
      '.gx-ann-body{display:flex;flex-direction:column;gap:6px;font-size:14.5px;line-height:1.85;color:#e2e8f0;font-weight:600}' +
      '.gx-ann-body p{margin:0;word-break:break-word}' +
      '.gx-ann-sig-wrap{display:flex;flex-direction:column;align-items:flex-end;margin-top:10px;padding-top:8px;' +
        'border-top:1px dashed rgba(148,163,184,.22)}' +
      '.gx-ann-sig{font-family:"Aref Ruqaa","Amiri","Traditional Arabic","Segoe Print",cursive;font-size:24px;' +
        'font-weight:700;font-style:italic;line-height:1.35;color:#fde68a;letter-spacing:.01em;' +
        'transform:rotate(-2deg);display:inline-block;padding:0 4px}' +
      '.gx-ann-sig-line{width:112px;height:12px;margin-top:-2px;opacity:.85;color:#fbbf24;display:block}' +
      '.gx-ann-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(148,163,184,.16);overflow:hidden}' +
      '.gx-ann-bar i{display:block;height:100%;width:100%;transform-origin:right center;' +
        'background:linear-gradient(90deg,#22d3ee,#3b82f6);animation:gxAnnBar ' + LOCK_SECONDS + 's linear forwards}' +
      '@keyframes gxAnnBar{from{transform:scaleX(1)}to{transform:scaleX(0)}}' +
      'html.light-mode .gx-ann-card{background:rgba(255,255,255,.97);color:#0f172a;border-color:rgba(217,119,6,.42);' +
        'box-shadow:0 22px 48px -18px rgba(15,23,42,.32),0 0 0 1px rgba(15,23,42,.04)}' +
      'html.light-mode .gx-ann-card.gx-ann-2{border-color:rgba(124,58,237,.38)}' +
      'html.light-mode .gx-ann-card.gx-ann-3{border-color:rgba(2,132,199,.42)}' +
      'html.light-mode .gx-ann-head{border-bottom-color:#e2e8f0}' +
      'html.light-mode .gx-ann-badge{color:#0369a1}' +
      'html.light-mode .gx-ann-close{background:#f1f5f9;border-color:#cbd5e1;color:#475569}' +
      'html.light-mode .gx-ann-close .gx-ann-sec{color:#0369a1}' +
      'html.light-mode .gx-ann-close.is-ready{background:#e0f2fe;border-color:#0284c7;color:#0369a1}' +
      'html.light-mode .gx-ann-close.is-ready:hover{background:#bae6fd;color:#0f172a}' +
      'html.light-mode .gx-ann-body{color:#334155}' +
      'html.light-mode .gx-ann-sig-wrap{border-top-color:#e2e8f0}' +
      'html.light-mode .gx-ann-sig{color:#b45309}' +
      'html.light-mode .gx-ann-sig-line{color:#d97706}' +
      'html.light-mode .gx-ann-bar{background:#e2e8f0}' +
      '@media(max-width:600px){' +
        '.gx-ann-stack{top:10px;width:calc(100vw - 20px);max-height:calc(100dvh - 20px);gap:10px}' +
        '.gx-ann-card{border-radius:15px;padding:13px 14px 14px}' +
        '.gx-ann-head{margin-bottom:8px;padding-bottom:8px}' +
        '.gx-ann-badge{font-size:12.5px}' +
        '.gx-ann-close{min-height:30px;padding:0 10px;font-size:11.5px}' +
        '.gx-ann-body{gap:5px;font-size:13.5px;line-height:1.78}' +
        '.gx-ann-sig{font-size:21px}' +
      '}' +
      '@media print{.gx-ann-stack{display:none!important}}';
    document.head.appendChild(st);
  }

  function mount() {
    var deadlineMs = getDeadlineMs();
    if (Date.now() >= deadlineMs) return;
    if (document.getElementById('gxAnnStack')) return;
    injectStyles();

    var stack = document.createElement('aside');
    stack.id = 'gxAnnStack';
    stack.className = 'gx-ann-stack';
    stack.setAttribute('dir', 'rtl');
    stack.setAttribute('lang', 'ar');
    stack.setAttribute('role', 'region');
    stack.setAttribute('aria-label', 'رسائل من م. حسين');

    /* Auto-remove all announcements immediately when the final exam countdown expires */
    var remainingMs = deadlineMs - Date.now();
    if (remainingMs > 0 && remainingMs < 2147483647) {
      setTimeout(function () {
        var el = document.getElementById('gxAnnStack');
        if (el) el.remove();
      }, remainingMs);
    }

    function closeCard(card, key, onAfterClose) {
      safeSet(key, '1');
      card.style.maxHeight = card.offsetHeight + 'px';
      void card.offsetHeight;
      card.classList.add('is-closing');
      setTimeout(function () {
        card.remove();
        if (onAfterClose) onAfterClose();
        if (!stack.querySelector('.gx-ann-card')) stack.remove();
      }, 280);
    }

    function createCard(opts) {
      var card = document.createElement('section');
      card.className = 'gx-ann-card ' + opts.extraClass;
      card.setAttribute('aria-label', opts.ariaLabel);

      var head = document.createElement('div');
      head.className = 'gx-ann-head' + (opts.badge ? '' : ' no-title');

      if (opts.badge) {
        var badge = document.createElement('span');
        badge.className = 'gx-ann-badge';
        badge.textContent = opts.badge;
        head.appendChild(badge);
      }

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gx-ann-close';

      var body = document.createElement('div');
      body.className = 'gx-ann-body';
      body.innerHTML = opts.bodyHtml;

      head.appendChild(btn);
      card.appendChild(head);
      card.appendChild(body);

      var iv = null;
      if (opts.timed) {
        btn.disabled = true;
        btn.setAttribute('aria-label', 'انتظر ' + LOCK_SECONDS + ' ثوانٍ لإغلاق الرسالة');
        btn.innerHTML = '<span>إغلاق بعد</span><b class="gx-ann-sec">' + LOCK_SECONDS + '</b><span>ث</span>';

        var bar = document.createElement('div');
        bar.className = 'gx-ann-bar';
        bar.setAttribute('aria-hidden', 'true');
        bar.innerHTML = '<i></i>';
        card.appendChild(bar);

        var left = LOCK_SECONDS;
        iv = setInterval(function () {
          left--;
          if (left > 0) {
            var secEl = btn.querySelector('.gx-ann-sec');
            if (secEl) secEl.textContent = String(left);
            btn.setAttribute('aria-label', 'انتظر ' + left + ' ثوانٍ لإغلاق الرسالة');
          } else {
            clearInterval(iv);
            iv = null;
            btn.disabled = false;
            btn.classList.add('is-ready');
            btn.setAttribute('aria-label', 'إغلاق الرسالة');
            btn.innerHTML = '<span>إغلاق</span><span class="gx-ann-x" aria-hidden="true">✕</span>';
            bar.style.display = 'none';
          }
        }, 1000);
      } else {
        btn.disabled = false;
        btn.classList.add('is-ready');
        btn.setAttribute('aria-label', 'إغلاق الرسالة');
        btn.innerHTML = '<span>إغلاق</span><span class="gx-ann-x" aria-hidden="true">✕</span>';
      }

      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        if (iv) clearInterval(iv);
        closeCard(card, opts.storageKey, opts.onClose);
      });

      return card;
    }

    var msg3Shown = false;
    function showMsg3IfReady() {
      if (msg3Shown || closed3 || !closed1 || !closed2) return;
      msg3Shown = true;
      stack.appendChild(createCard({
        storageKey: KEY_3,
        extraClass: 'gx-ann-3',
        badge: 'كلام مهم بعيدًا عن الهزار',
        ariaLabel: 'كلام مهم بعيدًا عن الهزار',
        timed: true,
        bodyHtml:
          '<p>عايزك تدعي كتير، و ياريت لو تصلي ركعتين تدعي فيهم كتير قوي إن ربنا يوفقك بكرا ... و لو تكرمت تذكرني في دعوتك و بالتوفيق ليكم كلكم ان شاء الله ♡.</p>' +
          '<div class="gx-ann-sig-wrap" aria-label="توقيع حسين محمد">' +
            '<span class="gx-ann-sig">حسين محمد</span>' +
            '<svg class="gx-ann-sig-line" viewBox="0 0 120 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
              '<path d="M4 10 C32 3, 74 12, 116 4" />' +
            '</svg>' +
          '</div>',
        onClose: function () { closed3 = true; }
      }));
    }

    if (!closed1) {
      stack.appendChild(createCard({
        storageKey: KEY_1,
        extraClass: 'gx-ann-1',
        badge: null,
        ariaLabel: 'رسالة من م. حسين',
        timed: false,
        bodyHtml:
          '<p>قول للزمان يقف بينا ، قوله ده لو يرجع...</p>' +
          '<p>هذاكر أول بأول ومش هعمل كده تاني 🥲</p>',
        onClose: function () {
          closed1 = true;
          showMsg3IfReady();
        }
      }));
    }

    if (!closed2) {
      stack.appendChild(createCard({
        storageKey: KEY_2,
        extraClass: 'gx-ann-2',
        badge: null,
        ariaLabel: 'رسالة من م. حسين',
        timed: false,
        bodyHtml:
          '<p>دعواتكم للDevolper لانه كرف للماده دي و ميعرفش كلمه فيها</p>' +
          '<p>والإلكترونيات شكلها هتعمل معاه الواجب بكرا 😆</p>',
        onClose: function () {
          closed2 = true;
          showMsg3IfReady();
        }
      }));
    }

    if (closed1 && closed2 && !closed3) {
      showMsg3IfReady();
    }

    document.body.appendChild(stack);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
