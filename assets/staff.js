/* مرصد — صفحة الموظف */
(function () {
  'use strict';
  var M = window.Mirsad, Api = M.Api, UI = M.UI, U = M.U, $ = UI.$, $$ = UI.$$;
  var SKEY = 'mirsad-staff';
  var MAX_FILES = 5, MAX_SIZE = 10 * 1024 * 1024;

  var state = {
    token: null, me: null, today: U.today(), deadline: '',
    reports: [], kind: 'daily', period: null, editing: null,
    newFiles: [], removeFiles: [], calMonth: null, sending: false
  };

  $$('[data-mark]').forEach(function (el) { el.outerHTML = UI.mark(+el.dataset.mark, !!el.dataset.light); });

  /* ============================ الدخول ============================ */
  // الخطوة 1: اسم المستخدم + كلمة المرور  ←  الخطوة 2: رمز من 6 أرقام على واتساب

  var userInput = $('#userInput'), passInput = $('#passInput'), loginMsg = $('#loginMsg'), codeMsg = $('#codeMsg');
  var challenge = '', cdLeft = 0, ttlLeft = 0, ticker = null, verifying = false;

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
      openCodeStep(res);
    });
  });

  var codeBox = UI.codeInput($('#codeBoxes'), 6, function (code) {
    if (verifying) return;
    verifying = true;
    codeBox.disable(true);
    setCodeMsg('');
    Api.loginVerify(challenge, code).then(function (res) {
      verifying = false;
      codeBox.disable(false);
      if (!res || !res.ok) {
        if (res && res.code === 'RESTART') { backToLogin(res.message); return; }
        setCodeMsg((res && res.message) || 'تعذر التحقق');
        codeBox.shake(); codeBox.clear();
        return;
      }
      stopTicker();
      passInput.value = '';
      U.session.set(SKEY, { token: res.token });
      state.token = res.token;
      state.me = res.me;
      // آخر موعد واسم الجهة يجون من session_info
      Api.sessionInfo(res.token).then(function (info) {
        if (info && info.ok) applySession(info);
        enterApp();
      });
    });
  });

  function setCodeMsg(text, info) {
    codeMsg.textContent = text;
    codeMsg.classList.toggle('info', !!info);
  }

  function applySession(info) {
    if (info.me) state.me = info.me;
    state.deadline = info.deadline || '';
    if (info.today) state.today = String(info.today).slice(0, 10);
    if (info.company) $('#companyName').textContent = info.company;
  }

  function openCodeStep(res) {
    $('#formLogin').classList.add('hidden');
    $('#stepCode').classList.remove('hidden');
    $('#codePhone').textContent = res.phone || '';
    setCodeMsg(res.resent === false ? 'أرسلنا لك رمز قبل شوي. استخدمه، أو انتظر وأعد الإرسال.' : '', true);
    codeBox.clear();
    startTicker(res.cooldown || 60, res.ttl || 300);
  }

  function backToLogin(msg) {
    stopTicker();
    challenge = '';
    $('#stepCode').classList.add('hidden');
    $('#formLogin').classList.remove('hidden');
    loginMsg.textContent = msg || '';
    passInput.value = '';
    (userInput.value ? passInput : userInput).focus();
  }
  $('#backBtn').addEventListener('click', function () { backToLogin(''); });

  $('#resendBtn').addEventListener('click', function () {
    var btn = this;
    UI.busy(btn, true);
    Api.loginResend(challenge).then(function (res) {
      UI.busy(btn, false);
      if (!res || !res.ok) {
        if (res && res.code === 'RESTART') { backToLogin(res.message); return; }
        setCodeMsg((res && res.message) || 'تعذر الإرسال');
        renderTicker();
        return;
      }
      setCodeMsg('');
      if (res.resent !== false) UI.toast('أرسلنا رمز جديد على واتساب');
      codeBox.clear();
      startTicker(res.cooldown || 60, res.ttl || 300);
    });
  });

  function mmss(s) { return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
  function startTicker(cd, ttl) {
    stopTicker(); cdLeft = cd; ttlLeft = ttl; renderTicker();
    ticker = setInterval(function () { cdLeft = Math.max(0, cdLeft - 1); ttlLeft = Math.max(0, ttlLeft - 1); renderTicker(); }, 1000);
  }
  function stopTicker() { clearInterval(ticker); ticker = null; }
  function renderTicker() {
    var r = $('#resendBtn');
    r.disabled = cdLeft > 0;
    r.textContent = cdLeft > 0 ? 'إعادة الإرسال بعد ' + cdLeft + ' ث' : 'إعادة الإرسال';
    $('#ttlText').innerHTML = ttlLeft > 0 ? 'الرمز صالح <span class="num">' + mmss(ttlLeft) + '</span>' : 'انتهت صلاحية الرمز. اضغط إعادة الإرسال';
  }

  // اسم الجهة في صفحة الدخول
  function showCompany() {
    Api.publicInfo().then(function (r) {
      if (!r || !r.ok || !r.company) return;
      $$('.auth-brand b, .auth-mobile-brand b').forEach(function (el) { el.textContent = r.company; });
      document.title = r.company + ' · تسجيل الدخول';
    });
  }

  /* ============================ الجلسة ============================ */

  function enterApp() {
    $('#viewAuth').classList.add('hidden');
    $('#viewApp').classList.remove('hidden');
    $('#meName').textContent = state.me.name;
    $('#meNo').textContent = state.me.empNo;
    $('#meDept').textContent = state.me.dept || state.me.title || '';
    document.title = 'مرصد · ' + state.me.name;
    load();
  }

  function sessionExpired() {
    U.session.del(SKEY);
    UI.toast('انتهت الجلسة. سجّل دخولك من جديد', 'bad');
    setTimeout(function () { location.reload(); }, 1200);
  }

  $('#signOutBtn').addEventListener('click', function () {
    Api.signOut(state.token).then(function () { U.session.del(SKEY); location.reload(); });
  });
  $('#brandLink').addEventListener('click', function (e) { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

  (function boot() {
    var saved = U.session.get(SKEY);
    if (!saved || !saved.token) { showCompany(); userInput.focus(); return; }
    Api.sessionInfo(saved.token).then(function (res) {
      if (!res || !res.ok) { U.session.del(SKEY); showCompany(); userInput.focus(); return; }
      state.token = saved.token;
      applySession(res);
      enterApp();
    });
  })();

  function load() {
    return Api.myReports(state.token).then(function (res) {
      if (!res || !res.ok) { if (res && res.code === 'SESSION') return sessionExpired(); UI.toast((res && res.message) || 'تعذر التحميل', 'bad'); return; }
      state.reports = res.reports || [];
      if (res.today) state.today = String(res.today).slice(0, 10);
      if (!state.period) state.period = state.today;
      renderAll();
    });
  }

  function findReport(kind, start) {
    return state.reports.filter(function (r) { return r.kind === kind && String(r.periodStart).slice(0, 10) === start; })[0] || null;
  }
  function isWorkday(iso) { var d = U.parse(iso).getUTCDay(); return d !== 5 && d !== 6; }

  /* ============================ العرض ============================ */

  function renderAll() {
    renderHello(); renderStats(); renderReturned(); renderPeriods(); loadIntoForm(); renderCalendar(); renderHistory();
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

  function streak() {
    var d = findReport('daily', state.today) ? state.today : U.addDays(state.today, -1), n = 0, guard = 0;
    while (guard++ < 120) {
      if (!isWorkday(d)) { d = U.addDays(d, -1); continue; }
      if (!findReport('daily', d)) break;
      n++; d = U.addDays(d, -1);
    }
    return n;
  }

  function renderStats() {
    var month = state.today.slice(0, 7);
    var inMonth = state.reports.filter(function (r) { return String(r.periodStart).slice(0, 7) === month; }).length;
    var pending = state.reports.filter(function (r) { return r.status === 'pending'; }).length;
    var returned = state.reports.filter(function (r) { return r.status === 'returned'; }).length;
    var s = streak();
    $('#stats').innerHTML =
      stat(inMonth, 'تقارير هذا الشهر') +
      stat(s, s === 1 ? 'يوم عمل متتالي' : 'أيام عمل متتالية') +
      stat(pending, 'بانتظار المراجعة') +
      stat(returned, 'مطلوب تعديلها', returned > 0);
  }
  function stat(n, label, warn) { return '<div class="stat' + (warn ? ' warn' : '') + '"><b>' + n + '</b><span>' + label + '</span></div>'; }

  function renderReturned() {
    var list = state.reports.filter(function (r) { return r.status === 'returned'; });
    var box = $('#returnedBox');
    if (!list.length) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = '<div class="card-head"><h3>رجعت لك ' + (list.length === 1 ? 'تقرير يحتاج تعديل' : list.length + ' تقارير تحتاج تعديل') + '</h3></div>' +
      list.map(function (r) {
        return '<div class="ret-item"><div class="grow"><b>' + U.esc(U.period(r)) + '</b> <span class="faint num">' + U.esc(r.ref) + '</span>' +
          '<p>' + U.esc(r.note) + '</p></div><button class="btn sm accent" data-edit="' + U.esc(r.id) + '">تعديل</button></div>';
      }).join('');
    $$('[data-edit]', box).forEach(function (b) { b.addEventListener('click', function () { openForEdit(b.dataset.edit); }); });
  }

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
  var progressTouched = false;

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
    $('#composer').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { f.done.focus(); }, 400);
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
      return load();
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

  function renderHistory() {
    var list = state.reports.slice(0, 40);
    $('#histCount').textContent = state.reports.length ? state.reports.length + ' تقرير' : '';
    $('#history').innerHTML = list.length ? list.map(function (r) {
      return '<li><button type="button" data-id="' + U.esc(r.id) + '"><div class="t"><b>' + U.esc(U.period(r)) + '</b>' +
        '<small>' + U.KIND[r.kind] + ' · <span class="num">' + U.esc(r.ref) + '</span></small></div>' +
        '<span class="chip ' + r.status + '">' + U.STATUS[r.status] + '</span></button></li>';
    }).join('') : '<li class="empty">لسا ما أرسلت أي تقرير</li>';
    $$('#history [data-id]').forEach(function (b) { b.addEventListener('click', function () { showDetail(b.dataset.id); }); });
  }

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

  // تنبيه لو المستخدم بيقفل الصفحة والتقرير ما انرسل
  window.addEventListener('beforeunload', function (e) { if (state.sending) { e.preventDefault(); e.returnValue = ''; } });
})();
