/* مرصد — صفحة الموظف */
(function () {
  'use strict';
  var M = window.Mirsad, Api = M.Api, UI = M.UI, U = M.U, $ = UI.$, $$ = UI.$$;
  var Boot = window.MirsadBoot || { done: function () {} };
  var SKEY = 'mirsad-staff';
  var MAX_FILES = 5, MAX_SIZE = 10 * 1024 * 1024;

  var state = {
    token: null, me: null, today: U.today(), deadline: '',
    reports: [], kind: 'daily', period: null, editing: null,
    newFiles: [], removeFiles: [], calMonth: null, sending: false
  };

  $$('[data-mark]').forEach(function (el) { el.outerHTML = UI.mark(+el.dataset.mark, !!el.dataset.light); });

  /* ============================ الدخول ============================ */
  // الخطوة 1: اسم المستخدم + كلمة المرور
  // الخطوة 2: الرمز من تطبيق المصادقة (وأول مرة: ربط التطبيق برمز QR)

  var userInput = $('#userInput'), passInput = $('#passInput'), loginMsg = $('#loginMsg');
  var challenge = '', verifying = false, issuer = 'مرصد';

  userInput.addEventListener('input', function () { loginMsg.textContent = ''; });
  passInput.addEventListener('input', function () { loginMsg.textContent = ''; });

  // إظهار/إخفاء كلمة المرور
  $('#passEye').addEventListener('click', function () {
    var show = passInput.type === 'password';
    passInput.type = show ? 'text' : 'password';
    this.setAttribute('aria-pressed', show ? 'true' : 'false');
    this.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
    passInput.focus();
  });
  // تنبيه Caps Lock
  ['keydown', 'keyup'].forEach(function (ev) {
    passInput.addEventListener(ev, function (e) {
      if (e.getModifierState) $('#capsHint').classList.toggle('hidden', !e.getModifierState('CapsLock'));
    });
  });
  passInput.addEventListener('blur', function () { $('#capsHint').classList.add('hidden'); });

  $('#forgotBtn').addEventListener('click', function () { $('#forgotText').classList.toggle('hidden'); });

  $('#formLogin').addEventListener('submit', function (e) {
    e.preventDefault();
    var user = userInput.value.trim(), pass = passInput.value;
    if (!user) { loginMsg.textContent = 'اكتب اسم المستخدم'; userInput.focus(); return; }
    if (!pass) { loginMsg.textContent = 'اكتب كلمة المرور'; passInput.focus(); return; }
    var btn = $('#loginBtn');
    UI.busy(btn, true);
    Api.loginStart(user, pass).then(function (res) {
      UI.busy(btn, false);
      if (!res || !res.ok) {
        loginMsg.textContent = (res && res.message) || 'تعذر تسجيل الدخول';
        if (res && res.code === 'BADPASS') { passInput.value = ''; passInput.focus(); }
        return;
      }
      challenge = res.challenge;
      if (res.step === 'enroll') openEnroll(res); else openStep('#stepCode', codeBox);
    });
  });

  function showStep(id) {
    ['#formLogin', '#stepEnroll', '#stepCode'].forEach(function (x) { $(x).classList.toggle('hidden', x !== id); });
  }
  function openStep(id, box) {
    showStep(id);
    $(id === '#stepCode' ? '#codeMsg' : '#enrollMsg').textContent = '';
    box.clear();
  }

  // رابط otpauth: يفتح Google Authenticator أو Microsoft Authenticator ويضيف الحساب
  function otpUri(r) {
    var label = encodeURIComponent(r.issuer || issuer) + ':' + encodeURIComponent(r.account);
    return 'otpauth://totp/' + label + '?secret=' + r.secret + '&issuer=' + encodeURIComponent(r.issuer || issuer) +
      '&algorithm=SHA1&digits=6&period=30';
  }
  function openEnroll(r) {
    var uri = otpUri(r);
    $('#secretKey').textContent = r.secret.replace(/(.{4})/g, '$1 ').trim();
    $('#otpLink').href = uri;
    var box = $('#qrBox');
    box.innerHTML = '';
    if (window.qrcode) {
      var qr = window.qrcode(0, 'M');
      qr.addData(uri);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
    } else {
      box.innerHTML = '<p class="muted">تعذر عرض الرمز. استخدم «أدخل المفتاح يدوي» تحت.</p>';
    }
    openStep('#stepEnroll', enrollBox);
  }
  $('#copyKey').addEventListener('click', function () {
    U.copy($('#secretKey').textContent.replace(/\s/g, '')).then(function (ok) { UI.toast(ok ? 'نسخنا المفتاح' : 'حدد المفتاح وانسخه يدوي', ok ? 'ok' : 'bad'); });
  });

  function verify(box, msgEl, code) {
    if (verifying) return;
    verifying = true;
    box.disable(true);
    msgEl.textContent = '';
    Api.loginVerify(challenge, code).then(function (res) {
      verifying = false;
      box.disable(false);
      if (!res || !res.ok) {
        if (res && res.code === 'RESTART') { backToLogin(res.message); return; }
        msgEl.textContent = (res && res.message) || 'تعذر التحقق';
        box.shake(); box.clear();
        return;
      }
      passInput.value = '';
      Sess.set({ token: res.token });
      state.token = res.token;
      state.me = res.me;
      if (res.enrolled) UI.toast('تم تفعيل تطبيق المصادقة. المرة الجاية خذ الرمز منه مباشرة', 'ok', 6000);
      Api.sessionInfo(res.token).then(function (info) {
        if (info && info.ok) applySession(info);
        enterApp();
      });
    });
  }
  var codeBox = UI.codeInput($('#codeBoxes'), 6, function (code) { verify(codeBox, $('#codeMsg'), code); });
  var enrollBox = UI.codeInput($('#enrollBoxes'), 6, function (code) { verify(enrollBox, $('#enrollMsg'), code); });

  function applySession(info) {
    if (info.me) state.me = info.me;
    state.deadline = info.deadline || '';
    if (info.today) state.today = String(info.today).slice(0, 10);
    if (info.company) $$('.company-name').forEach(function (el) { el.textContent = info.company; });
  }

  function backToLogin(msg) {
    challenge = '';
    showStep('#formLogin');
    loginMsg.textContent = msg || '';
    passInput.value = '';
    (userInput.value ? passInput : userInput).focus();
  }
  $$('[data-back]').forEach(function (b) { b.addEventListener('click', function () { backToLogin(''); }); });

  // اسم الجهة في صفحة الدخول
  function showCompany() {
    Api.publicInfo().then(function (r) {
      if (!r || !r.ok || !r.company) return;
      issuer = r.company;
      $$('.auth-brand b, .auth-mobile-brand b, .issuer-name').forEach(function (el) { el.textContent = r.company; });
      document.title = r.company + ' · تسجيل الدخول';
    });
  }

  /* ============================ الجلسة ============================ */
  // الجلسة تنحفظ على الجهاز (12 ساعة من السيرفر)، فالتحديث وفتح الرابط من جديد ما يطلّعك
  var Sess = {
    get: function () { return U.store.get(SKEY, null) || U.session.get(SKEY); },
    set: function (v) { U.store.set(SKEY, v); U.session.del(SKEY); },
    del: function () { U.store.del(SKEY); U.session.del(SKEY); }
  };

  function initials(name) { var p = String(name || '').trim().split(/\s+/); return (p[0] || '').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : ''); }

  function enterApp() {
    $('#viewAuth').classList.add('hidden');
    $('#viewApp').classList.remove('hidden');
    var me = state.me;
    $$('.me-name').forEach(function (el) { el.textContent = me.name; });
    $$('.me-sub').forEach(function (el) { el.textContent = me.title || me.dept || me.empNo; });
    $$('.me-avatar').forEach(function (el) { el.textContent = initials(me.name); });
    renderProfile();
    route();
    load(true).then(function () { Boot.done(); });
    startPolling();
  }

  function sessionExpired() {
    Sess.del();
    UI.toast('انتهت الجلسة. سجّل دخولك من جديد', 'bad');
    setTimeout(function () { location.reload(); }, 1200);
  }

  $$('[data-signout]').forEach(function (b) {
    b.addEventListener('click', function () {
      UI.busy(b, true);
      Api.signOut(state.token).then(function () { Sess.del(); location.hash = ''; location.reload(); });
    });
  });

  (function boot() {
    var saved = Sess.get();
    var toLogin = function (msg) { Boot.done(); showCompany(); if (msg) loginMsg.textContent = msg; userInput.focus(); };
    if (!saved || !saved.token) return toLogin();
    Api.sessionInfo(saved.token).then(function (res) {
      if (!res || !res.ok) {
        // جلسة منتهية: نمسحها. خطأ اتصال: نخليها عشان يرجع لما يرجع النت
        if (res && res.code === 'SESSION') { Sess.del(); return toLogin(); }
        return toLogin((res && res.message) || 'تعذر الاتصال');
      }
      state.token = saved.token;
      Sess.set({ token: saved.token });
      applySession(res);
      enterApp();
    });
  })();

  // first = أول تحميل (يعبّي النموذج). التحديث التلقائي ما يلمس اللي يكتبه الموظف
  function load(first) {
    return Api.myReports(state.token).then(function (res) {
      if (!res || !res.ok) { if (res && res.code === 'SESSION') return sessionExpired(); if (first) UI.toast((res && res.message) || 'تعذر التحميل', 'bad'); return; }
      var before = state.reports;
      state.reports = res.reports || [];
      if (res.today) state.today = String(res.today).slice(0, 10);
      if (!state.period) state.period = state.today;
      if (first) renderAll();
      else {
        renderDashboard();
        renderPeriods();
        // لو التقرير المفتوح تغيّرت حالته (اعتمدته الإدارة أو رجّعته) نحدّث النموذج
        var cur = findReport(state.kind, state.period);
        if (cur && state.editing && (cur.status !== state.editing.status || cur.revision !== state.editing.revision) && !formDirty()) loadIntoForm();
        announce(before);
      }
    });
  }

  // تنبيه لو وصل جديد من الإدارة أثناء ما الصفحة مفتوحة
  function announce(before) {
    var old = {}; before.forEach(function (r) { old[r.id] = r.status + '|' + r.reviewedAt; });
    state.reports.forEach(function (r) {
      if (!(r.id in old) || old[r.id] === r.status + '|' + r.reviewedAt) return;
      if (r.status === 'returned') UI.toast('رجع لك تقرير ' + U.period(r) + ' للتعديل', 'info', 6000);
      if (r.status === 'approved') UI.toast('اعتمدت الإدارة تقرير ' + U.period(r), 'ok', 5000);
    });
  }

  var pollTimer = null;
  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(function () { if (!document.hidden && !state.sending) load(false); }, 90000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && state.token && !state.sending) load(false); });
  }

  function findReport(kind, start) {
    return state.reports.filter(function (r) { return r.kind === kind && String(r.periodStart).slice(0, 10) === start; })[0] || null;
  }
  function isWorkday(iso) { var d = U.parse(iso).getUTCDay(); return d !== 5 && d !== 6; }

  /* ============================ التنقل ============================ */
  // كل صفحة لها رابط (#home، #new، #reports، #account)، فالتحديث يرجّعك لنفس المكان

  var TITLES = { home: 'الرئيسية', 'new': 'تقرير جديد', reports: 'تقاريري', account: 'حسابي' };
  function currentView() { var v = (location.hash || '#home').slice(1); return TITLES[v] ? v : 'home'; }
  function route() {
    var v = currentView();
    $$('.view').forEach(function (s) { s.classList.toggle('hidden', s.dataset.view !== v); });
    $$('.side-links a, .tabbar a').forEach(function (a) { a.classList.toggle('on', a.dataset.view === v); });
    $('#topTitle').textContent = v === 'new' ? $('#composerTitle').textContent : TITLES[v];
    document.title = TITLES[v] + ' · ' + ($('.company-name').textContent || 'مرصد');
    closeBell();
    window.scrollTo(0, 0);
    if (v === 'account') loadAccount();
  }
  window.addEventListener('hashchange', route);
  function go(v) { if (currentView() === v) route(); else location.hash = '#' + v; }

  window.addEventListener('scroll', function () { $('.app-top').classList.toggle('scrolled', window.scrollY > 4); }, { passive: true });

  /* ============================ المظهر ============================ */

  var Theme = window.MirsadTheme;
  function renderThemeSeg() {
    var m = Theme.get();
    $$('#themeSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === m); });
  }
  $('#themeBtn').addEventListener('click', function () { Theme.set(Theme.isDark() ? 'light' : 'dark'); renderThemeSeg(); });
  $$('#themeSeg button').forEach(function (b) { b.addEventListener('click', function () { Theme.set(b.dataset.v); renderThemeSeg(); }); });
  renderThemeSeg();

  /* ============================ العرض ============================ */

  function renderAll() {
    renderDashboard(); renderPeriods(); loadIntoForm();
  }
  function renderDashboard() {
    renderHello(); renderToday(); renderStats(); renderNotes(); renderCalendar(); renderHistory(); renderBell();
    var ret = state.reports.filter(function (r) { return r.status === 'returned'; }).length;
    $$('.nav-badge').forEach(function (el) { el.textContent = ret || ''; });
  }

  function renderHello() {
    var h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', hour12: false }).format(new Date()));
    var first = state.me.name.split(' ')[0];
    $('#helloText').textContent = (h < 12 ? 'صباح الخير، ' : 'مساء الخير، ') + first;
    $('#todayText').textContent = U.longDate(state.today);
    var r = findReport('daily', state.today);
    var el = $('#todayState');
    if (r) el.innerHTML = '<span class="today-pill ok"><i></i>تقرير اليوم وصل · <span class="faint">' + U.esc(U.STATUS[r.status]) + '</span></span>';
    else if (isWorkday(state.today)) el.innerHTML = '<span class="today-pill"><i></i>تقرير اليوم ما وصل' + (state.deadline ? ' · آخر موعد <span class="num">' + U.esc(state.deadline) + '</span>' : '') + '</span>';
    else el.innerHTML = '<span class="today-pill ok"><i></i>إجازة نهاية الأسبوع</span>';
  }

  var ICO = {
    pen: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
    check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.6L16 9.5"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
  };

  // بطاقة تقرير اليوم: وش المطلوب منك الحين
  function renderToday() {
    var r = findReport('daily', state.today), card = $('#todayCard'), html;
    var ret = state.reports.filter(function (x) { return x.status === 'returned'; });
    if (ret.length) {
      html = '<span class="big-ico ret">' + ICO.back + '</span><div class="grow"><h3>' + (ret.length === 1 ? 'عندك تقرير راجع للتعديل' : 'عندك ' + ret.length + ' تقارير راجعة للتعديل') + '</h3>' +
        '<p>' + U.esc(U.period(ret[0])) + ': ' + U.esc(String(ret[0].note).slice(0, 120)) + '</p></div>' +
        '<button class="btn accent" data-edit="' + U.esc(ret[0].id) + '">عدّل التقرير</button>';
    } else if (r) {
      html = '<span class="big-ico done">' + ICO.check + '</span><div class="grow"><h3>تقرير اليوم وصل</h3>' +
        '<p>' + U.esc(U.STATUS[r.status]) + ' · أرسلته ' + U.esc(U.relative(r.submittedAt)) + ' · <span class="num">' + U.esc(r.ref) + '</span></p></div>' +
        '<button class="btn ghost" data-show="' + U.esc(r.id) + '">عرض</button>' +
        (r.status !== 'approved' ? '<button class="btn plain" data-edit="' + U.esc(r.id) + '">تعديل</button>' : '');
    } else if (isWorkday(state.today)) {
      html = '<span class="big-ico todo">' + ICO.pen + '</span><div class="grow"><h3>اكتب تقرير اليوم</h3>' +
        '<p>' + (state.deadline ? 'آخر موعد الساعة <span class="deadline">' + U.esc(state.deadline) + '</span>. ' : '') + 'دقيقتين وتخلص.</p></div>' +
        '<button class="btn primary" data-go="new">اكتب التقرير</button>';
    } else {
      html = '<span class="big-ico off">' + ICO.sun + '</span><div class="grow"><h3>إجازة نهاية الأسبوع</h3><p>استمتع بوقتك. تقدر ترسل التقرير الأسبوعي من صفحة تقرير جديد.</p></div>' +
        '<button class="btn ghost" data-weekly>التقرير الأسبوعي</button>';
    }
    card.innerHTML = html;
    bindActions(card);
  }

  function bindActions(el) {
    $$('[data-edit]', el).forEach(function (b) { b.addEventListener('click', function () { openForEdit(b.dataset.edit); }); });
    $$('[data-show]', el).forEach(function (b) { b.addEventListener('click', function () { showDetail(b.dataset.show); }); });
    $$('[data-go]', el).forEach(function (b) { b.addEventListener('click', function () { newReport('daily', state.today); }); });
    $$('[data-weekly]', el).forEach(function (b) { b.addEventListener('click', function () { newReport('weekly', U.weekStart(state.today)); }); });
  }
  function newReport(kind, period) {
    state.kind = kind; state.period = period;
    $$('#kindSeg button').forEach(function (x) { x.classList.toggle('on', x.dataset.kind === kind); });
    renderPeriods(); loadIntoForm();
    go('new');
    setTimeout(function () { if (!f.done.disabled) f.done.focus(); }, 250);
  }

  function workdaysBetween(from, to) { var n = 0, d = from; while (d <= to) { if (isWorkday(d)) n++; d = U.addDays(d, 1); } return n; }

  // التزامي: نسبة أيام العمل اللي أرسلت فيها تقرير هذا الشهر (لين أمس، أو اليوم لو أرسلت)
  function renderStats() {
    var month = state.today.slice(0, 7), first = month + '-01';
    var sentToday = !!findReport('daily', state.today);
    var upto = sentToday ? state.today : U.addDays(state.today, -1);
    var due = upto >= first ? workdaysBetween(first, upto) : 0;
    var sent = state.reports.filter(function (r) { var d = String(r.periodStart).slice(0, 10); return r.kind === 'daily' && d >= first && d <= upto && isWorkday(d); }).length;
    var pct = due ? Math.min(100, Math.round(sent / due * 100)) : 100;
    var ring = $('#ring');
    ring.className = 'ring' + (pct >= 80 ? '' : pct >= 50 ? ' mid' : ' low');
    $('.val', ring).style.strokeDasharray = pct + ' 100';
    $('#ringVal').textContent = due ? pct + '%' : '—';
    $('#statsMonth').textContent = U.monthName(+month.slice(5, 7) - 1) + ' · ' + sent + ' من ' + due + ' يوم';

    var ws = U.weekStart(state.today), weekHours = 0;
    state.reports.forEach(function (r) { var d = String(r.periodStart).slice(0, 10); if (r.kind === 'daily' && d >= ws && r.hours != null) weekHours += r.hours; });
    var approved = state.reports.filter(function (r) { return r.status === 'approved'; }).length;
    var pending = state.reports.filter(function (r) { return r.status === 'pending'; }).length;
    var s = streak();
    $('#miniStats').innerHTML =
      mini(s, s === 1 ? 'يوم متتالي' : 'أيام متتالية') +
      mini(fmtH(weekHours), 'ساعة هذا الأسبوع') +
      mini(approved, 'تقرير معتمد') +
      mini(pending, 'قيد المراجعة');

    // ساعات آخر 10 أيام عمل
    var days = [], d = state.today, guard = 0;
    while (days.length < 10 && guard++ < 30) { if (isWorkday(d)) days.unshift(d); d = U.addDays(d, -1); }
    var vals = days.map(function (x) { var r = findReport('daily', x); return r && r.hours != null ? r.hours : null; });
    var max = Math.max(8, Math.max.apply(null, vals.map(function (v) { return v || 0; })));
    var withH = vals.filter(function (v) { return v != null; });
    $('#hoursAvg').textContent = withH.length ? 'المتوسط ' + fmtH(withH.reduce(function (a, b) { return a + b; }, 0) / withH.length) + ' س' : '';
    $('#hbars').innerHTML = days.map(function (x, i) {
      var v = vals[i];
      return '<div class="' + (v != null ? 'has' : '') + (x === state.today ? ' today' : '') + '" title="' + U.esc(U.longDate(x)) + ': ' + (v == null ? 'ما فيه' : v + ' ساعة') + '">' +
        '<i style="height:' + (v ? Math.max(4, Math.round(v / max * 100)) : 3) + '%"></i><em>' + U.parse(x).getUTCDate() + '</em></div>';
    }).join('');
  }
  function mini(n, label, warn) { return '<div' + (warn ? ' class="warn"' : '') + '><b>' + n + '</b><span>' + label + '</span></div>'; }
  function fmtH(n) { return Math.round(n * 10) / 10; }

  function streak() {
    var d = findReport('daily', state.today) ? state.today : U.addDays(state.today, -1), n = 0, guard = 0;
    while (guard++ < 120) {
      if (!isWorkday(d)) { d = U.addDays(d, -1); continue; }
      if (!findReport('daily', d)) break;
      n++; d = U.addDays(d, -1);
    }
    return n;
  }

  // ملاحظات الإدارة: الراجعة للتعديل أولاً، ثم آخر الملاحظات على التقارير المعتمدة
  function renderNotes() {
    var ret = state.reports.filter(function (r) { return r.status === 'returned'; });
    var recent = state.reports.filter(function (r) { return r.status === 'approved' && r.note; })
      .sort(function (a, b) { return String(b.reviewedAt).localeCompare(String(a.reviewedAt)); }).slice(0, 4);
    var html = ret.map(function (r) {
      return '<li><span class="chip returned">تعديل</span><div class="t"><b>' + U.esc(U.period(r)) + '</b> <small class="num">' + U.esc(r.ref) + '</small>' +
        '<p>' + U.esc(r.note) + '</p></div><button class="btn sm accent" data-edit="' + U.esc(r.id) + '">تعديل</button></li>';
    }).join('') + recent.map(function (r) {
      return '<li><span class="chip approved">معتمد</span><div class="t"><b>' + U.esc(U.period(r)) + '</b> <small>' + U.esc(U.relative(r.reviewedAt)) + '</small>' +
        '<p>' + U.esc(r.note) + '</p></div><button class="btn sm plain" data-show="' + U.esc(r.id) + '">عرض</button></li>';
    }).join('');
    $('#notesList').innerHTML = html || '<li class="empty"><div class="ok-empty">' + ICO.check + 'ما فيه ملاحظات. كل شي تمام</div></li>';
    bindActions($('#notesList'));
  }

  /* ============================ الإشعارات ============================ */

  function seenKey() { return 'mirsad-seen:' + state.me.empNo; }
  function notifications() {
    var items = [], now = new Date().toISOString();
    if (isWorkday(state.today) && !findReport('daily', state.today)) {
      items.push({ id: 'rem:' + state.today, at: now, tone: 'bad', ico: ICO.clock, title: 'ما أرسلت تقرير اليوم',
        text: state.deadline ? 'آخر موعد الساعة ' + state.deadline : 'اكتبه قبل نهاية الدوام', act: function () { newReport('daily', state.today); } });
    }
    state.reports.forEach(function (r) {
      if (!r.reviewedAt || U.diffDays(state.today, String(r.reviewedAt).slice(0, 10)) > 14) return;
      if (r.status === 'returned') items.push({ id: 'ret:' + r.id + ':' + r.reviewedAt, at: r.reviewedAt, tone: 'warn', ico: ICO.back,
        title: 'رجع لك تقرير ' + U.period(r) + ' للتعديل', text: r.note, act: function () { openForEdit(r.id); } });
      else if (r.status === 'approved') items.push({ id: 'ok:' + r.id + ':' + r.reviewedAt, at: r.reviewedAt, tone: 'ok', ico: ICO.check,
        title: 'اعتمدت الإدارة تقرير ' + U.period(r), text: r.note || '', act: function () { showDetail(r.id); } });
    });
    return items.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
  }
  var bellItems = [];
  function renderBell(keepNew) {
    var seen = U.store.get(seenKey(), []);
    bellItems = notifications();
    var unread = bellItems.filter(function (x) { return seen.indexOf(x.id) < 0; });
    $('#bellCount').textContent = unread.length ? (unread.length > 9 ? '9+' : unread.length) : '';
    $('#bellSub').textContent = bellItems.length ? '' : '';
    $('#bellList').innerHTML = bellItems.length ? bellItems.map(function (x, i) {
      var isNew = keepNew ? keepNew.indexOf(x.id) >= 0 : seen.indexOf(x.id) < 0;
      return '<li class="' + (isNew ? 'new' : '') + '"><button type="button" data-i="' + i + '"><span class="ico ' + x.tone + '">' + x.ico + '</span>' +
        '<span class="t"><b>' + U.esc(x.title) + '</b>' + (x.text ? '<p>' + U.esc(x.text) + '</p>' : '') +
        (x.id.indexOf('rem:') === 0 ? '' : '<small>' + U.esc(U.relative(x.at)) + '</small>') + '</span></button></li>';
    }).join('') : '<li class="empty">ما فيه إشعارات جديدة</li>';
    $$('#bellList [data-i]').forEach(function (b) {
      b.addEventListener('click', function () { var x = bellItems[+b.dataset.i]; closeBell(); x.act(); });
    });
  }
  function openBell() {
    var seen = U.store.get(seenKey(), []);
    var fresh = bellItems.filter(function (x) { return seen.indexOf(x.id) < 0; }).map(function (x) { return x.id; });
    U.store.set(seenKey(), seen.concat(fresh).slice(-300));   // فتح القائمة = قراءة الكل
    renderBell(fresh);
    $('#bellPanel').classList.remove('hidden');
    $('#bellBtn').setAttribute('aria-expanded', 'true');
  }
  function closeBell() {
    $('#bellPanel').classList.add('hidden');
    $('#bellBtn').setAttribute('aria-expanded', 'false');
  }
  $('#bellBtn').addEventListener('click', function (e) {
    e.stopPropagation();
    if ($('#bellPanel').classList.contains('hidden')) openBell(); else { closeBell(); renderBell(); }
  });
  $('#bellPanel').addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('click', function () { if (!$('#bellPanel').classList.contains('hidden')) { closeBell(); renderBell(); } });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeBell(); });

  // اختيار الفترة: آخر 7 أيام للتقرير اليومي، وآخر 5 أسابيع للأسبوعي
  function periodOptions() {
    var out = [], i;
    if (state.kind === 'daily') {
      for (i = 0; i <= 7; i++) {
        var d = U.addDays(state.today, -i);
        out.push({ start: d, top: i === 0 ? 'اليوم' : i === 1 ? 'أمس' : U.dayName(d), main: U.shortDate(d) });
      }
    } else {
      var ws = U.weekStart(state.today);
      for (i = 0; i <= 4; i++) {
        var s = U.addDays(ws, -7 * i);
        out.push({ start: s, top: i === 0 ? 'هذا الأسبوع' : i === 1 ? 'الأسبوع الماضي' : 'قبل ' + i + ' أسابيع', main: U.shortDate(s) });
      }
    }
    return out;
  }

  function renderPeriods() {
    var opts = periodOptions();
    if (!opts.some(function (o) { return o.start === state.period; })) state.period = opts[0].start;
    $('#periodLabel').textContent = state.kind === 'daily' ? 'اليوم' : 'الأسبوع (من الأحد)';
    $('#periods').innerHTML = opts.map(function (o) {
      var r = findReport(state.kind, o.start);
      return '<button type="button" class="period' + (o.start === state.period ? ' on' : '') + '" data-p="' + o.start + '">' +
        (r ? '<i class="dot ' + r.status + '" title="' + U.esc(U.STATUS[r.status]) + '"></i>' : '') +
        '<small>' + U.esc(o.top) + '</small><b>' + U.esc(o.main) + '</b></button>';
    }).join('');
    $$('#periods .period').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.p === state.period) return;
        state.period = b.dataset.p;
        renderPeriods(); loadIntoForm();
      });
    });
  }

  $$('#kindSeg button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.kind === state.kind) return;
      state.kind = b.dataset.kind;
      $$('#kindSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
      state.period = null;
      renderPeriods(); loadIntoForm();
    });
  });

  /* ============================ النموذج ============================ */

  var f = { done: $('#fDone'), next: $('#fNext'), blockers: $('#fBlockers'), hours: $('#fHours'), progress: $('#fProgress') };
  var progressTouched = false, dirty = false;
  function formDirty() { return dirty || state.newFiles.length > 0 || state.removeFiles.length > 0; }

  function draftKey() { return 'mirsad-draft:' + state.me.empNo + ':' + state.kind + ':' + state.period; }

  function loadIntoForm() {
    var r = findReport(state.kind, state.period);
    state.editing = r;
    state.newFiles = []; state.removeFiles = [];
    $('#reportMsg').textContent = '';
    var banner = $('#banner'), locked = !!(r && r.status === 'approved');

    if (r) {
      banner.className = 'banner ' + r.status;
      banner.innerHTML = r.status === 'approved'
        ? '<b>معتمد.</b> هذا التقرير اعتمدته الإدارة ' + (r.reviewedAt ? U.relative(r.reviewedAt) : '') + ' وما يتعدّل. <span class="num">' + U.esc(r.ref) + '</span>'
        : r.status === 'returned'
          ? '<b>رجع لك للتعديل.</b> عدّل المطلوب وأرسله من جديد.<div class="note">' + U.esc(r.note) + '</div>'
          : '<b>أرسلته ' + U.relative(r.submittedAt) + '.</b> تقدر تعدّله لين تراجعه الإدارة. <span class="num">' + U.esc(r.ref) + '</span>';
      fill(r);
    } else {
      banner.className = 'banner hidden';
      var d = U.store.get(draftKey(), null);
      fill(d || {});
      $('#draftNote').textContent = d ? 'رجّعنا المسودة اللي كتبتها ' + U.relative(d.at) : '';
    }
    [f.done, f.next, f.blockers, f.hours, f.progress].forEach(function (el) { el.disabled = locked; });
    $('#drop').classList.toggle('hidden', locked);
    $('#submitBtn').classList.toggle('hidden', locked);
    $('#submitBtn').textContent = r ? (r.status === 'returned' ? 'إرسال بعد التعديل' : 'حفظ التعديل') : 'إرسال التقرير';
    $('#composerTitle').textContent = r ? (locked ? 'تقرير معتمد' : 'تعديل التقرير') : 'تقرير جديد';
    if (currentView() === 'new') $('#topTitle').textContent = $('#composerTitle').textContent;
    dirty = false;
    $('#cancelEdit').classList.add('hidden');
    f.hours.max = state.kind === 'daily' ? 24 : 80;
    f.hours.placeholder = state.kind === 'daily' ? '8' : '40';
    renderFiles();
  }

  function fill(r) {
    f.done.value = r.done || '';
    f.next.value = r.next || '';
    f.blockers.value = r.blockers || '';
    f.hours.value = r.hours == null ? '' : r.hours;
    progressTouched = r.progress != null && r.progress !== '';
    f.progress.value = progressTouched ? r.progress : 0;
    renderProgress(); renderCount();
    if (r.id || !r.at) $('#draftNote').textContent = '';
  }

  function renderProgress() { $('#progressVal').textContent = progressTouched ? f.progress.value + '%' : '—'; }
  function renderCount() { var n = f.done.value.length; $('#doneCount').textContent = n ? n + ' / 4000' : ''; }
  f.progress.addEventListener('input', function () { progressTouched = true; renderProgress(); saveDraft(); });
  f.done.addEventListener('input', renderCount);

  var draftTimer;
  function saveDraft() {
    if (state.editing) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      var d = collect();
      if (!d.done && !d.next && !d.blockers && d.hours === '') { U.store.del(draftKey()); $('#draftNote').textContent = ''; return; }
      d.at = new Date().toISOString();
      U.store.set(draftKey(), d);
      $('#draftNote').textContent = 'حُفظت مسودة على هذا الجهاز';
    }, 500);
  }
  [f.done, f.next, f.blockers, f.hours].forEach(function (el) { el.addEventListener('input', saveDraft); });
  [f.done, f.next, f.blockers, f.hours, f.progress].forEach(function (el) { el.addEventListener('input', function () { dirty = true; }); });

  function collect() {
    return {
      done: f.done.value.trim(), next: f.next.value.trim(), blockers: f.blockers.value.trim(),
      hours: f.hours.value === '' ? '' : f.hours.value, progress: progressTouched ? Number(f.progress.value) : ''
    };
  }

  function openForEdit(id) {
    var r = state.reports.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    var start = String(r.periodStart).slice(0, 10);
    if (!periodOptionsFor(r.kind).some(function (o) { return o === start; })) {
      UI.toast('انتهت مهلة تعديل هذا التقرير. تواصل مع الإدارة', 'bad'); return;
    }
    state.kind = r.kind;
    $$('#kindSeg button').forEach(function (x) { x.classList.toggle('on', x.dataset.kind === r.kind); });
    state.period = start;
    renderPeriods(); loadIntoForm();
    go('new');
    setTimeout(function () { f.done.focus(); }, 250);
  }
  function periodOptionsFor(kind) {
    var keep = state.kind; state.kind = kind;
    var o = periodOptions().map(function (x) { return x.start; });
    state.kind = keep; return o;
  }

  /* ---------- المرفقات ---------- */
  var drop = $('#drop'), fileInput = $('#fileInput');
  fileInput.addEventListener('change', function () { addFiles(fileInput.files); fileInput.value = ''; });
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });

  function keptCount() {
    var existing = state.editing ? state.editing.files.filter(function (x) { return state.removeFiles.indexOf(String(x.id)) < 0; }).length : 0;
    return existing + state.newFiles.length;
  }

  function addFiles(list) {
    Array.prototype.forEach.call(list, function (file) {
      if (keptCount() >= MAX_FILES) { UI.toast('الحد الأقصى ' + MAX_FILES + ' ملفات للتقرير', 'bad'); return; }
      if (file.size > MAX_SIZE) { UI.toast(file.name + ': أكبر من 10MB', 'bad'); return; }
      if (!file.size) { UI.toast(file.name + ': الملف فاضي', 'bad'); return; }
      var item = { file: file, type: null, checking: true };
      state.newFiles.push(item);
      U.sniff(file).then(function (type) {
        item.checking = false;
        if (!type) {
          state.newFiles.splice(state.newFiles.indexOf(item), 1);
          UI.toast(file.name + ': نوع الملف غير مدعوم', 'bad');
        } else item.type = type;
        renderFiles();
      });
    });
    renderFiles();
  }

  function ext(name) { return (String(name).split('.').pop() || '').slice(0, 4); }
  function renderFiles() {
    var html = '';
    if (state.editing) {
      state.editing.files.forEach(function (x) {
        var gone = state.removeFiles.indexOf(String(x.id)) >= 0;
        var locked = state.editing.status === 'approved';
        html += '<li class="' + (gone ? 'gone' : '') + '"><span class="ext">' + U.esc(ext(x.name)) + '</span><span class="nm">' + U.esc(x.name) + '</span>' +
          '<span class="faint num">' + U.size(x.size) + '</span>' +
          (locked ? '' : '<button type="button" class="x" data-rm="' + x.id + '" title="' + (gone ? 'تراجع' : 'حذف') + '">' + (gone ? '↺' : '✕') + '</button>') + '</li>';
      });
    }
    state.newFiles.forEach(function (x, i) {
      html += '<li><span class="ext">' + U.esc(ext(x.file.name)) + '</span><span class="nm">' + U.esc(x.file.name) + '</span>' +
        (x.uploading ? '<span class="prog"><i></i></span>' : '<span class="faint num">' + U.size(x.file.size) + '</span>') +
        '<button type="button" class="x" data-new="' + i + '" title="حذف">✕</button></li>';
    });
    $('#fileList').innerHTML = html;
    $$('#fileList [data-rm]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.rm, k = state.removeFiles.indexOf(id);
        if (k >= 0) {
          if (keptCount() >= MAX_FILES) { UI.toast('الحد الأقصى ' + MAX_FILES + ' ملفات', 'bad'); return; }
          state.removeFiles.splice(k, 1);
        } else state.removeFiles.push(id);
        renderFiles();
      });
    });
    $$('#fileList [data-new]').forEach(function (b) {
      b.addEventListener('click', function () { if (state.sending) return; state.newFiles.splice(+b.dataset.new, 1); renderFiles(); });
    });
  }

  /* ---------- الإرسال ---------- */
  $('#reportForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.sending) return;
    var msg = $('#reportMsg'), d = collect();
    msg.textContent = '';
    if (d.done.length < 5) { msg.textContent = 'اكتب وش أنجزت (5 أحرف على الأقل)'; f.done.focus(); return; }
    var maxH = state.kind === 'daily' ? 24 : 80;
    if (d.hours !== '' && (isNaN(+d.hours) || +d.hours < 0 || +d.hours > maxH)) { msg.textContent = 'عدد الساعات من 0 إلى ' + maxH; f.hours.focus(); return; }
    if (state.newFiles.some(function (x) { return x.checking; })) { msg.textContent = 'انتظر لين نتأكد من الملفات'; return; }

    var btn = $('#submitBtn');
    state.sending = true;
    UI.busy(btn, true);
    uploadAll().then(function (slots) {
      return Api.saveReport(state.token, {
        kind: state.kind, periodStart: state.period,
        done: d.done, next: d.next, blockers: d.blockers, hours: d.hours, progress: d.progress,
        slots: slots, removeFiles: state.removeFiles
      });
    }).then(function (res) {
      state.sending = false;
      UI.busy(btn, false);
      if (!res || !res.ok) {
        if (res && res.code === 'SESSION') return sessionExpired();
        msg.textContent = (res && res.message) || 'تعذر الإرسال'; return;
      }
      U.store.del(draftKey());
      UI.toast(res.created ? 'وصل تقريرك. رقمه ' + res.report.ref : 'تم حفظ التعديل', 'ok', 4500);
      return load(true).then(function () { go('home'); });
    }).catch(function (err) {
      state.sending = false;
      UI.busy(btn, false);
      state.newFiles.forEach(function (x) { x.uploading = false; });
      renderFiles();
      msg.textContent = (err && err.message) || 'تعذر رفع الملفات. حاول مرة ثانية';
    });
  });

  // رفع الملفات واحد ورا الثاني (أخف على الجوال)
  function uploadAll() {
    var slots = [], chain = Promise.resolve();
    state.newFiles.forEach(function (x) {
      chain = chain.then(function () {
        if (x.slot) { slots.push(x.slot); return; }
        x.uploading = true; renderFiles();
        return Api.uploadFile(state.token, x.file, x.type).then(function (res) {
          x.uploading = false;
          if (!res || !res.ok) throw new Error(x.file.name + ': ' + ((res && res.message) || 'تعذر الرفع'));
          x.slot = res.slot; slots.push(res.slot);
          renderFiles();
        });
      });
    });
    return chain.then(function () { return slots; });
  }

  /* ============================ التقويم والسجل ============================ */

  function renderCalendar() {
    if (!state.calMonth) state.calMonth = state.today.slice(0, 7);
    var y = +state.calMonth.slice(0, 4), m = +state.calMonth.slice(5, 7) - 1;
    $('#calTitle').textContent = U.monthName(m) + ' ' + y;
    var first = new Date(Date.UTC(y, m, 1)), days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var html = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'].map(function (d) { return '<span class="h">' + d + '</span>'; }).join('');
    for (var i = 0; i < first.getUTCDay(); i++) html += '<span></span>';
    for (var d = 1; d <= days; d++) {
      var iso = U.iso(new Date(Date.UTC(y, m, d))), r = findReport('daily', iso), cls = 'd';
      if (iso > state.today) cls += ' future';
      else if (r) cls += ' ' + r.status;
      else if (!isWorkday(iso)) cls += ' off';
      else if (U.diffDays(state.today, iso) <= 120 && iso !== state.today) cls += ' missing';
      if (iso === state.today) cls += ' today';
      html += '<button type="button" class="' + cls + '"' + (r ? ' data-id="' + U.esc(r.id) + '"' : ' tabindex="-1"') +
        ' title="' + U.esc(U.longDate(iso) + (r ? ' · ' + U.STATUS[r.status] : '')) + '">' + d + '</button>';
    }
    $('#cal').innerHTML = html;
    $$('#cal [data-id]').forEach(function (b) { b.addEventListener('click', function () { showDetail(b.dataset.id); }); });
    var minMonth = U.addDays(state.today, -120).slice(0, 7);
    $('#calPrev').disabled = state.calMonth <= minMonth;
    $('#calNext').disabled = state.calMonth >= state.today.slice(0, 7);
  }
  function shiftMonth(n) {
    var y = +state.calMonth.slice(0, 4), m = +state.calMonth.slice(5, 7) - 1 + n;
    var d = new Date(Date.UTC(y, m, 1));
    state.calMonth = U.iso(d).slice(0, 7);
    renderCalendar();
  }
  $('#calPrev').addEventListener('click', function () { shiftMonth(-1); });
  $('#calNext').addEventListener('click', function () { shiftMonth(1); });

  var hist = { status: '', kind: '', q: '' };
  function renderHistory() {
    var q = hist.q.toLowerCase();
    var list = state.reports.filter(function (r) {
      return (!hist.status || r.status === hist.status) && (!hist.kind || r.kind === hist.kind) &&
        (!q || [r.ref, r.done, r.next, r.blockers, r.note, U.period(r)].join(' ').toLowerCase().indexOf(q) >= 0);
    });
    $('#histCount').textContent = list.length + ' تقرير';
    $('#history').innerHTML = list.length ? list.map(function (r) {
      return '<li><button type="button" data-id="' + U.esc(r.id) + '"><div class="t"><b>' + U.esc(U.period(r)) + '<span class="kind-tag">' + U.KIND[r.kind] + '</span></b>' +
        '<p>' + U.esc(String(r.done).split('\n')[0]) + '</p></div>' +
        '<div class="meta"><span class="chip ' + r.status + '">' + U.STATUS[r.status] + '</span><small class="num">' + U.esc(r.ref) + '</small></div></button></li>';
    }).join('') : '<li class="empty">' + (state.reports.length ? 'ما فيه تقارير تطابق البحث' : 'لسا ما أرسلت أي تقرير') + '</li>';
    $$('#history [data-id]').forEach(function (b) { b.addEventListener('click', function () { showDetail(b.dataset.id); }); });
  }
  $$('#histStatus button').forEach(function (b) {
    b.addEventListener('click', function () {
      hist.status = b.dataset.v;
      $$('#histStatus button').forEach(function (x) { x.classList.toggle('on', x === b); });
      renderHistory();
    });
  });
  $('#histKind').addEventListener('change', function () { hist.kind = this.value; renderHistory(); });
  $('#histQ').addEventListener('input', function () { hist.q = this.value.trim(); renderHistory(); });

  function showDetail(id) {
    var r = state.reports.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    var canEdit = r.status !== 'approved' && periodOptionsFor(r.kind).indexOf(String(r.periodStart).slice(0, 10)) >= 0;
    var m = UI.modal(
      '<div class="detail"><div class="row between gap"><h3>' + U.esc(U.period(r)) + '</h3><span class="chip ' + r.status + '">' + U.STATUS[r.status] + '</span></div>' +
      '<div class="kv"><span>تقرير ' + U.KIND[r.kind] + '</span><span class="num">' + U.esc(r.ref) + '</span><span>أُرسل ' + U.esc(U.stamp(r.submittedAt)) + '</span>' +
      (r.revision > 1 ? '<span>تعديل رقم ' + (r.revision - 1) + '</span>' : '') + '</div>' +
      (r.note ? '<div class="banner ' + r.status + '" style="margin-top:14px"><b>ملاحظة الإدارة</b><div class="note">' + U.esc(r.note) + '</div></div>' : '') +
      '<h4>الإنجاز</h4><div class="body">' + U.esc(r.done) + '</div>' +
      (r.next ? '<h4>الخطة الجاية</h4><div class="body">' + U.esc(r.next) + '</div>' : '') +
      (r.blockers ? '<h4>العوائق</h4><div class="body">' + U.esc(r.blockers) + '</div>' : '') +
      '<div class="kv" style="margin-top:14px"><span>الساعات <b class="num">' + (r.hours == null ? '—' : r.hours) + '</b></span>' +
      '<span>الإنجاز <b class="num">' + (r.progress == null ? '—' : r.progress + '%') + '</b></span>' +
      '<span>المرفقات <b class="num">' + r.files.length + '</b></span></div>' +
      '<div class="row end gap"><button class="btn ghost" data-close>إغلاق</button>' + (canEdit ? '<button class="btn primary" data-edit>تعديل</button>' : '') + '</div></div>',
      { noFocus: true });
    var e = $('[data-edit]', m.el);
    if (e) e.addEventListener('click', function () { m.close(); openForEdit(r.id); });
  }

  /* ============================ حسابي ============================ */

  function renderProfile() {
    var me = state.me;
    $('#profTitle').textContent = [me.title, me.dept].filter(Boolean).join(' · ') || 'موظف';
    var rows = [['الرقم الوظيفي', '<span class="num">' + U.esc(me.empNo) + '</span>'], ['اسم المستخدم', '<span class="num">' + U.esc(me.username || '') + '</span>'],
      ['القسم', U.esc(me.dept || '—')], ['المسمى الوظيفي', U.esc(me.title || '—')]];
    if (me.phone) rows.push(['الجوال', '<span class="num">' + U.esc(me.phone) + '</span>']);
    $('#profInfo').innerHTML = rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>'; }).join('');
  }

  var DEV_ICO = '<span class="sec-ico"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg></span>';
  function loadAccount() {
    if (!state.token) return;
    Api.mySessions(state.token).then(function (res) {
      if (!res || !res.ok) {
        if (res && res.code === 'SESSION') return sessionExpired();
        $('#devices').innerHTML = '<li class="empty">' + U.esc((res && res.message) || 'تعذر التحميل') + '</li>'; return;
      }
      $('#passInfo').textContent = res.passChangedAt ? 'آخر تغيير ' + U.relative(res.passChangedAt) : '—';
      $('#totpInfo').textContent = res.totpSince ? 'مربوط من ' + U.relative(res.totpSince) : 'مربوط';
      var others = res.sessions.filter(function (x) { return !x.current; }).length;
      $('#signOthersBtn').classList.toggle('hidden', !others);
      $('#devices').innerHTML = res.sessions.map(function (x) {
        return '<li>' + DEV_ICO + '<div class="grow"><b>' + U.esc(x.device || 'جهاز') + '</b><small>دخل ' + U.esc(U.relative(x.at)) + '</small></div>' +
          (x.current ? '<span class="chip approved plain">هذا الجهاز</span>' : '') + '</li>';
      }).join('');
    });
  }

  $('#signOthersBtn').addEventListener('click', function () {
    UI.confirm('الخروج من الأجهزة الثانية', 'بيطلع حسابك من كل الأجهزة ما عدا هذا الجهاز.', 'خروج').then(function (ok) {
      if (!ok) return;
      Api.signOutOthers(state.token).then(function (res) {
        if (!res || !res.ok) { if (res && res.code === 'SESSION') return sessionExpired(); UI.toast((res && res.message) || 'تعذر', 'bad'); return; }
        UI.toast(res.count ? 'طلعنا حسابك من ' + res.count + (res.count === 1 ? ' جهاز' : ' أجهزة') : 'ما فيه أجهزة ثانية', 'ok');
        loadAccount();
      });
    });
  });

  $('#changePassBtn').addEventListener('click', function () {
    var eye = '<button type="button" class="pass-eye" aria-label="إظهار كلمة المرور" aria-pressed="false"><svg class="eye-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><svg class="eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17.7 17.7 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg></button>';
    var field = function (id, label, ac, hint) {
      return '<div class="field"><label for="' + id + '">' + label + (hint ? ' <small>' + hint + '</small>' : '') + '</label>' +
        '<div class="pass-wrap"><input class="input ltr" id="' + id + '" type="password" dir="ltr" autocomplete="' + ac + '" maxlength="64">' + eye + '</div></div>';
    };
    var m = UI.modal('<h3>تغيير كلمة المرور</h3><form class="stack" id="cpForm" novalidate>' +
      '<input type="text" class="sr" autocomplete="username" value="' + U.esc(state.me.username || '') + '" tabindex="-1" aria-hidden="true">' +
      field('cpOld', 'كلمة المرور الحالية', 'current-password') +
      field('cpNew', 'كلمة المرور الجديدة', 'new-password', '8 أحرف على الأقل، حروف وأرقام') +
      field('cpNew2', 'أعد كتابتها', 'new-password') +
      '<p class="form-msg" id="cpMsg" role="alert"></p>' +
      '<p class="faint" style="font-size:12.5px">بعد التغيير يطلع حسابك من الأجهزة الثانية، وهذا الجهاز يبقى.</p>' +
      '<div class="row end gap"><button type="button" class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="cpSave" type="submit">حفظ</button></div></form>');
    $$('.pass-eye', m.el).forEach(function (b) {
      b.addEventListener('click', function () {
        var inp = b.previousElementSibling, show = inp.type === 'password';
        inp.type = show ? 'text' : 'password'; b.setAttribute('aria-pressed', show ? 'true' : 'false');
      });
    });
    $('#cpForm', m.el).addEventListener('submit', function (e) {
      e.preventDefault();
      var o = $('#cpOld', m.el).value, n = $('#cpNew', m.el).value, n2 = $('#cpNew2', m.el).value, msg = $('#cpMsg', m.el);
      msg.textContent = '';
      if (!o) { msg.textContent = 'اكتب كلمة المرور الحالية'; return; }
      if (n.length < 8 || !/\d/.test(n) || !/\D/.test(n)) { msg.textContent = 'كلمة المرور الجديدة 8 أحرف على الأقل، فيها حروف وأرقام'; return; }
      if (state.me.username && n.toLowerCase().indexOf(state.me.username) >= 0) { msg.textContent = 'كلمة المرور لازم ما تحتوي اسم المستخدم'; return; }
      if (n !== n2) { msg.textContent = 'كلمتا المرور الجديدتين غير متطابقتين'; return; }
      var btn = $('#cpSave', m.el);
      UI.busy(btn, true);
      Api.changePassword(state.token, o, n).then(function (res) {
        UI.busy(btn, false);
        if (!res || !res.ok) { if (res && res.code === 'SESSION') return sessionExpired(); msg.textContent = (res && res.message) || 'تعذر الحفظ'; return; }
        m.close();
        UI.toast('تم تغيير كلمة المرور', 'ok');
        loadAccount();
      });
    });
  });

  // تنبيه لو المستخدم بيقفل الصفحة والتقرير ما انرسل
  window.addEventListener('beforeunload', function (e) { if (state.sending) { e.preventDefault(); e.returnValue = ''; } });
})();
