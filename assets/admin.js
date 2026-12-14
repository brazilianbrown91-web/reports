/* مرصد — لوحة الإدارة */
(function () {
  'use strict';
  var Boot = window.MirsadBoot || { done: function () {} };
  var M = window.Mirsad, Api = M.Api, UI = M.UI, U = M.U, $ = UI.$, $$ = UI.$$;

  var S = {
    staff: [], reports: [], loadedFrom: null, today: U.today(), settings: {},
    ovDate: null, filter: { q: '', status: '', kind: '', dept: '', from: '', to: '' },
    selected: {}, view: [], logKind: ''
  };

  $$('[data-mark]').forEach(function (el) { el.outerHTML = UI.mark(+el.dataset.mark, !!el.dataset.light); });

  /* ============================ الدخول ============================ */

  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('#loginBtn'), msg = $('#loginMsg');
    var email = $('#lEmail').value.trim(), pass = $('#lPass').value;
    msg.textContent = '';
    if (!email || !pass) { msg.textContent = 'اكتب الإيميل وكلمة المرور'; return; }
    UI.busy(btn, true);
    Api.adminSignIn(email, pass).then(function (res) {
      UI.busy(btn, false);
      if (!res || !res.ok) { msg.textContent = (res && res.message) || 'تعذر الدخول'; return; }
      afterAuth(res.email);
    });
  });

  function afterAuth(email) {
    var showLogin = function (m) {
      Boot.done();
      $('#viewLogin').classList.remove('hidden');
      $('#loginMsg').textContent = m;
    };
    Api.isAdmin().then(function (yes) {
      if (yes === true) return openApp(email);
      // خطأ اتصال أو قاعدة بيانات: لا نطلّعه من حسابه، نعرض السبب بس
      if (yes && yes.ok === false) return showLogin(yes.message);
      return Api.setupNeeded().then(function (need) {
        if (need && need.ok === false) return showLogin(need.message);
        Boot.done();
        if (need === true) {
          $('#loginForm').classList.add('hidden');
          $('#claimForm').classList.remove('hidden');
          $('#claimCode').focus();
        } else {
          $('#loginMsg').textContent = 'هذا الحساب ما له صلاحية إدارة. اطلب من مسؤول حالي يضيفه من الإعدادات.';
          Api.adminSignOut();
        }
      });
    });
  }

  $('#claimForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('#claimBtn');
    UI.busy(btn, true);
    Api.claimAdmin($('#claimCode').value.trim()).then(function (res) {
      UI.busy(btn, false);
      if (!res || !res.ok) { $('#claimMsg').textContent = (res && res.message) || 'تعذر التفعيل'; return; }
      Api.adminSession().then(function (s) { openApp(s && s.email); });
    });
  });
  $('#claimCancel').addEventListener('click', function () { Api.adminSignOut().then(function () { location.reload(); }); });
  $('#logoutBtn').addEventListener('click', function () { Api.adminSignOut().then(function () { location.reload(); }); });

  Api.adminSession().then(function (s) { if (s && s.email) afterAuth(s.email); else { Boot.done(); $('#lEmail').focus(); } });

  function openApp(email) {
    $('#viewLogin').classList.add('hidden');
    $('#viewApp').classList.remove('hidden');
    $('#adminEmail').textContent = email || '';
    S.email = email || '';
    $$('.me-avatar').forEach(function (a) { a.textContent = (S.email.charAt(0) || 'م').toUpperCase(); });
    Api.settings().then(function (st) {
      if (st && st.ok) {
        S.settings = st;
        if (st.today) S.today = String(st.today).slice(0, 10);
        if (st.company_name) setCompany(st.company_name);
      }
      S.ovDate = S.today;
      S.filter.from = U.addDays(S.today, -30);
      S.filter.to = S.today;
      $('#ovDate').value = S.ovDate; $('#ovDate').max = S.today;
      $('#fFrom').value = S.filter.from; $('#fTo').value = S.filter.to;
      return refresh();
    }).then(function () { route(); Boot.done(); });
  }

  function setCompany(name) { $$('.company-name').forEach(function (el) { el.textContent = name; }); }

  function refresh() {
    var from = U.addDays(S.today, -60);
    if (S.filter.from && S.filter.from < from) from = S.filter.from;
    return Promise.all([Api.staff(), Api.reports({ from: from, to: S.today })]).then(function (r) {
      if (!Array.isArray(r[0])) { UI.toast((r[0] && r[0].message) || 'تعذر تحميل الموظفين', 'bad'); r[0] = []; }
      if (!Array.isArray(r[1])) { UI.toast((r[1] && r[1].message) || 'تعذر تحميل التقارير', 'bad'); r[1] = []; }
      S.staff = r[0]; S.reports = r[1]; S.loadedFrom = from;
      var pending = S.reports.filter(function (x) { return x.status === 'pending'; }).length;
      $('#navPending').textContent = pending ? pending : '';
      fillDeptFilter();
      renderOverview(); renderReports(); renderStaff(); renderBell();
    });
  }

  $('#themeBtn').addEventListener('click', function () {
    var T = window.MirsadTheme; T.set(T.isDark() ? 'light' : 'dark');
  });

  /* ============================ التنقل ============================ */

  function route() {
    var tab = (location.hash || '#overview').slice(1);
    if (!$('[data-pane="' + tab + '"]')) tab = 'overview';
    $$('.tab').forEach(function (p) { p.classList.toggle('hidden', p.dataset.pane !== tab); });
    $$('#nav a').forEach(function (a) {
      a.classList.toggle('on', a.dataset.tab === tab);
      if (a.dataset.tab === tab) $('#topTitle').textContent = a.childNodes[1] ? a.childNodes[1].textContent.trim() : a.textContent.trim();
    });
    closeBell();
    if (tab === 'log') loadLog();
    if (tab === 'settings') fillSettings();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  /* ============================ نظرة عامة ============================ */

  function isWorkday(iso) { var d = U.parse(iso).getUTCDay(); return d !== 5 && d !== 6; }
  function activeStaff() { return S.staff.filter(function (s) { return s.active; }); }
  function dailyOn(day) { var m = {}; S.reports.forEach(function (r) { if (r.kind === 'daily' && r.periodStart === day) m[r.empNo] = r; }); return m; }
  function initials(name) { var p = String(name).trim().split(/\s+/); return (p[0] || '').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : ''); }

  var ICO = {
    send: '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-6 16-3-7z"/><path d="m11 13 9-9"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
    flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
    users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.6M17.5 14.5A5.5 5.5 0 0 1 20.5 19"/></svg>'
  };

  // البطاقة الكبيرة أعلى النظرة العامة: وش المطلوب منك الحين
  function renderTodayCard(day, act, nSent, pending) {
    var c = $('#todayCard'), html, when = day === S.today ? 'اليوم' : U.shortDate(day);
    var sub = '<p>أرسل ' + nSent + ' من ' + act.length + ' موظف تقرير ' + when + '.</p>';
    if (!act.length) {
      html = '<span class="big-ico off">' + ICO.users + '</span><div class="grow"><h3>ابدأ بإضافة موظفينك</h3><p>أضف الموظفين وأعطهم بيانات الدخول عشان يبدون يرسلون تقاريرهم.</p></div>' +
        '<a class="btn primary" href="#people">الموظفين</a>';
    } else if (pending.length) {
      var n = pending.length;
      html = '<span class="big-ico todo">' + ICO.clock + '</span><div class="grow"><h3>' +
        (n === 1 ? 'تقرير واحد ينتظر مراجعتك' : n === 2 ? 'تقريرين ينتظرون مراجعتك' : n + (n <= 10 ? ' تقارير' : ' تقرير') + ' تنتظر مراجعتك') + '</h3>' + sub + '</div>' +
        '<button class="btn primary" type="button" data-review>راجعها الآن</button>';
    } else {
      html = '<span class="big-ico done">' + ICO.check + '</span><div class="grow"><h3>ما فيه شي ينتظر مراجعتك</h3>' + sub + '</div>' +
        '<a class="btn ghost" href="#reports">كل التقارير</a>';
    }
    c.innerHTML = html;
    var b = c.querySelector('[data-review]');
    if (b) b.addEventListener('click', function () { setStatusFilter('pending'); location.hash = '#reports'; });
  }

  /* ============================ الإشعارات ============================ */

  function seenKey() { return 'mirsad-admin-seen:' + (S.email || ''); }
  function notifications() {
    var items = [], since = U.addDays(S.today, -2);
    S.reports.forEach(function (r) {
      if (r.status === 'pending') items.push({ id: 'p:' + r.id + ':' + r.submittedAt, at: r.submittedAt, tone: 'warn', ico: ICO.clock,
        title: r.name + ' أرسل تقرير ' + U.period(r), text: r.done || '', act: function () { openReport(r.id, []); } });
      if (r.blockers && r.periodStart >= since) items.push({ id: 'b:' + r.id, at: r.submittedAt, tone: 'bad', ico: ICO.flag,
        title: r.name + ' ذكر عائق', text: r.blockers, act: function () { openReport(r.id, []); } });
    });
    return items.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }).slice(0, 40);
  }
  var bellItems = [];
  function renderBell(keepNew) {
    var seen = U.store.get(seenKey(), []);
    bellItems = notifications();
    var unread = bellItems.filter(function (x) { return seen.indexOf(x.id) < 0; });
    $('#bellCount').textContent = unread.length ? (unread.length > 9 ? '9+' : unread.length) : '';
    $('#bellList').innerHTML = bellItems.length ? bellItems.map(function (x, i) {
      var isNew = keepNew ? keepNew.indexOf(x.id) >= 0 : seen.indexOf(x.id) < 0;
      return '<li class="' + (isNew ? 'new' : '') + '"><button type="button" data-i="' + i + '"><span class="ico ' + x.tone + '">' + x.ico + '</span>' +
        '<span class="t"><b>' + U.esc(x.title) + '</b>' + (x.text ? '<p>' + U.esc(x.text) + '</p>' : '') +
        (x.at ? '<small>' + U.esc(U.relative(x.at)) + '</small>' : '') + '</span></button></li>';
    }).join('') : '<li class="empty">ما فيه إشعارات جديدة</li>';
    $$('#bellList [data-i]').forEach(function (b) {
      b.addEventListener('click', function () { var x = bellItems[+b.dataset.i]; closeBell(); x.act(); });
    });
  }
  function openBell() {
    var seen = U.store.get(seenKey(), []);
    var fresh = bellItems.filter(function (x) { return seen.indexOf(x.id) < 0; }).map(function (x) { return x.id; });
    U.store.set(seenKey(), seen.concat(fresh).slice(-400));   // فتح القائمة = قراءة الكل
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
  window.addEventListener('scroll', function () { $('.app-top').classList.toggle('scrolled', window.scrollY > 4); }, { passive: true });

  function renderOverview() {
    var day = S.ovDate, act = activeStaff(), sent = dailyOn(day);
    var nSent = act.filter(function (s) { return sent[s.empNo]; }).length;
    var pending = S.reports.filter(function (r) { return r.status === 'pending'; });
    var returned = S.reports.filter(function (r) { return r.status === 'returned'; });
    var todays = Object.keys(sent).map(function (k) { return sent[k]; });
    var withProg = todays.filter(function (r) { return r.progress != null; });
    var avg = withProg.length ? Math.round(withProg.reduce(function (a, r) { return a + r.progress; }, 0) / withProg.length) : null;
    var pct = act.length ? Math.round(nSent / act.length * 100) : 0;

    $('#ovDateText').textContent = U.longDate(day) + (day === S.today ? ' · اليوم' : '') + (isWorkday(day) ? '' : ' · عطلة');
    var h = new Date().getHours();
    $('#helloText').textContent = (h < 12 ? 'صباح الخير' : 'مساء الخير') + (S.adminName ? '، ' + S.adminName : '');
    renderTodayCard(day, act, nSent, pending);
    $('#kpis').innerHTML =
      '<div class="kpi"><span class="k-ico ok">' + ICO.send + '</span><span>أرسلوا التقرير</span><b>' + nSent + ' <small>/ ' + act.length + '</small></b><div class="meter"><i style="width:' + pct + '%"></i></div></div>' +
      '<div class="kpi link" data-go="pending"><span class="k-ico pend">' + ICO.clock + '</span><span>بانتظار مراجعتك</span><b>' + pending.length + '</b></div>' +
      '<div class="kpi link' + (returned.length ? ' warn' : '') + '" data-go="returned"><span class="k-ico warn">' + ICO.back + '</span><span>رجعت للموظفين</span><b>' + returned.length + '</b></div>' +
      '<div class="kpi"><span class="k-ico">' + ICO.chart + '</span><span>متوسط الإنجاز المعلن</span><b>' + (avg == null ? '—' : avg + '%') + '</b></div>';
    $$('#kpis [data-go]').forEach(function (k) {
      k.addEventListener('click', function () { setStatusFilter(k.dataset.go); location.hash = '#reports'; });
    });

    // آخر 14 يوم عمل
    var days = [], d = day, guard = 0;
    while (days.length < 14 && guard++ < 40) { if (isWorkday(d)) days.unshift(d); d = U.addDays(d, -1); }
    var counts = {};
    S.reports.forEach(function (r) { if (r.kind === 'daily') counts[r.periodStart] = (counts[r.periodStart] || 0) + 1; });
    var total = Math.max(1, act.length);
    $('#bars').innerHTML = days.map(function (x) {
      var n = counts[x] || 0, p = Math.min(100, Math.round(n / total * 100));
      return '<div class="bar' + (x === day ? ' today' : '') + (p >= 100 ? ' full' : '') + '" title="' + U.esc(U.longDate(x)) + ': ' + n + ' من ' + act.length + '">' +
        '<b style="bottom:calc(' + p + '% + 20px)">' + p + '</b><i style="height:' + Math.max(1, p) + '%"></i><em>' + U.parse(x).getUTCDate() + '</em></div>';
    }).join('');

    // اللي ما أرسلوا
    var missing = act.filter(function (s) { return !sent[s.empNo]; });
    $('#missingList').innerHTML = missing.length ? missing.map(function (s) {
      return '<li><span class="avatar">' + U.esc(initials(s.name)) + '</span><div class="t"><b>' + U.esc(s.name) + '</b><small><span class="num">' + U.esc(s.empNo) + '</span> · ' + U.esc(s.dept || '—') + '</small></div>' +
        (isWorkday(day) && s.phone ? '<a class="btn wa sm" target="_blank" rel="noopener noreferrer" title="تذكير على واتساب" href="' +
          U.esc(U.waLink(s.phone, 'السلام عليكم ' + s.name.split(' ')[0] + '، تذكير بتقرير ' + U.longDate(day) + ' في بوابة التقارير:\n' + siteUrl())) + '">تذكير</a>' : '') + '</li>';
    }).join('') : '<li class="empty">' + (act.length ? 'الكل أرسل تقريره' : 'ما فيه موظفين نشطين') + '</li>';

    // الأقسام
    var depts = {};
    act.forEach(function (s) { var k = s.dept || 'بدون قسم'; depts[k] = depts[k] || { all: 0, sent: 0 }; depts[k].all++; if (sent[s.empNo]) depts[k].sent++; });
    var names = Object.keys(depts).sort(function (a, b) { return depts[b].all - depts[a].all; });
    $('#depts').innerHTML = names.length ? names.map(function (k) {
      var x = depts[k], p = Math.round(x.sent / x.all * 100);
      return '<div class="dept-row"><span>' + U.esc(k) + '</span><div class="track"><i style="width:' + p + '%"></i></div><span class="num">' + x.sent + '/' + x.all + '</span></div>';
    }).join('') : '<p class="muted">—</p>';

    // العوائق
    var since = U.addDays(day, -6);
    var blk = S.reports.filter(function (r) { return r.blockers && r.periodStart >= since && r.periodStart <= day; });
    $('#blockers').innerHTML = blk.length ? blk.slice(0, 30).map(function (r) {
      return '<li class="clickable" data-id="' + U.esc(r.id) + '"><span class="avatar">' + U.esc(initials(r.name)) + '</span><div class="t"><b>' + U.esc(r.name) +
        ' <span class="faint" style="font-weight:400;font-size:12px">' + U.esc(U.shortDate(r.periodStart)) + '</span></b><span class="clip">' + U.esc(r.blockers) + '</span></div></li>';
    }).join('') : '<li class="empty">ما أحد ذكر عوائق</li>';
    $$('#blockers [data-id]').forEach(function (li) { li.addEventListener('click', function () { openReport(li.dataset.id, []); }); });
  }

  $('#ovDate').addEventListener('change', function () {
    var v = this.value;
    if (!v || v > S.today) { this.value = S.ovDate; return; }
    S.ovDate = v;
    if (v < S.loadedFrom) { S.filter.from = v; $('#fFrom').value = v; refresh(); } else renderOverview();
  });
  $('#ovRefresh').addEventListener('click', function () { var b = this; UI.busy(b, true); refresh().then(function () { UI.busy(b, false); UI.toast('تم التحديث'); }); });

  /* ============================ التقارير ============================ */

  function fillDeptFilter() {
    var set = {};
    S.staff.forEach(function (s) { if (s.dept) set[s.dept] = 1; });
    S.reports.forEach(function (r) { if (r.dept) set[r.dept] = 1; });
    var cur = $('#fDept').value;
    $('#fDept').innerHTML = '<option value="">كل الأقسام</option>' + Object.keys(set).sort().map(function (d) {
      return '<option' + (d === cur ? ' selected' : '') + '>' + U.esc(d) + '</option>';
    }).join('');
  }

  function setStatusFilter(v) {
    S.filter.status = v;
    $$('#fStatus button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === v); });
    renderReports();
  }
  $$('#fStatus button').forEach(function (b) { b.addEventListener('click', function () { setStatusFilter(b.dataset.v); }); });

  var qTimer;
  $('#fQ').addEventListener('input', function () { clearTimeout(qTimer); qTimer = setTimeout(function () { S.filter.q = $('#fQ').value.trim(); renderReports(); }, 150); });
  $('#fKind').addEventListener('change', function () { S.filter.kind = this.value; renderReports(); });
  $('#fDept').addEventListener('change', function () { S.filter.dept = this.value; renderReports(); });
  $('#fFrom').addEventListener('change', function () {
    S.filter.from = this.value || U.addDays(S.today, -30);
    if (S.filter.from < S.loadedFrom) refresh(); else renderReports();
  });
  $('#fTo').addEventListener('change', function () { S.filter.to = this.value || S.today; renderReports(); });

  function norm(s) { return U.digits(s) === String(s) ? s : String(s).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); }

  function filtered() {
    var f = S.filter, q = f.q ? norm(f.q.replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 0x0660; })) : '';
    return S.reports.filter(function (r) {
      if (f.status && r.status !== f.status) return false;
      if (f.kind && r.kind !== f.kind) return false;
      if (f.dept && r.dept !== f.dept) return false;
      if (f.from && r.periodStart < f.from) return false;
      if (f.to && r.periodStart > f.to) return false;
      if (q) {
        var hay = norm([r.name, r.empNo, r.ref, r.dept, r.done, r.next, r.blockers].join(' '));
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderReports() {
    var list = S.view = filtered();
    Object.keys(S.selected).forEach(function (id) { if (!list.some(function (r) { return r.id === id && r.status === 'pending'; })) delete S.selected[id]; });
    $('#repCount').textContent = list.length + ' تقرير';
    $('#repEmpty').classList.toggle('hidden', list.length > 0);
    var rows = list.slice(0, 500).map(function (r) {
      var first = String(r.done).split('\n')[0].replace(/^[-•*\s]+/, '');
      return '<tr class="click' + (S.selected[r.id] ? ' sel' : '') + '" data-id="' + U.esc(r.id) + '">' +
        '<td class="w-check">' + (r.status === 'pending' ? '<input type="checkbox" data-check="' + U.esc(r.id) + '"' + (S.selected[r.id] ? ' checked' : '') + ' aria-label="تحديد">' : '') + '</td>' +
        '<td class="who"><b>' + U.esc(r.name) + '</b><small><span class="num">' + U.esc(r.empNo) + '</span> · ' + U.esc(r.dept || '—') + '</small></td>' +
        '<td><b style="font-weight:500">' + U.esc(r.kind === 'weekly' ? 'أسبوع ' + U.shortDate(r.periodStart) : U.shortDate(r.periodStart)) + '</b>' +
          '<small class="faint" style="display:block;font-size:12px">' + U.KIND[r.kind] + ' · <span class="num">' + U.esc(r.ref) + '</span></small></td>' +
        '<td class="hide-md"><div class="sum">' + U.esc(first) + '</div>' + (r.blockers ? '<span class="flag">● عوائق</span>' : '') +
          (r.files.length ? '<span class="flag" style="color:var(--faint)">' + r.files.length + ' مرفق</span>' : '') + '</td>' +
        '<td><span class="chip ' + r.status + '">' + U.STATUS[r.status] + '</span>' + (r.revision > 1 ? ' <small class="faint">ت' + (r.revision - 1) + '</small>' : '') + '</td>' +
        '<td class="hide-sm faint num" style="font-size:12.5px">' + U.esc(U.stamp(r.submittedAt)) + '</td></tr>';
    }).join('');
    $('#repTable tbody').innerHTML = rows;
    $$('#repTable tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.matches('input[type=checkbox]')) return;
        openReport(tr.dataset.id, S.view);
      });
    });
    $$('#repTable [data-check]').forEach(function (c) {
      c.addEventListener('change', function () {
        if (c.checked) S.selected[c.dataset.check] = 1; else delete S.selected[c.dataset.check];
        c.closest('tr').classList.toggle('sel', c.checked);
        renderBulk();
      });
    });
    var pend = list.filter(function (r) { return r.status === 'pending'; });
    $('#checkAll').checked = pend.length > 0 && pend.every(function (r) { return S.selected[r.id]; });
    $('#checkAll').disabled = !pend.length;
    renderBulk();
  }

  $('#checkAll').addEventListener('change', function () {
    var on = this.checked;
    S.view.forEach(function (r) { if (r.status === 'pending') { if (on) S.selected[r.id] = 1; else delete S.selected[r.id]; } });
    renderReports();
  });
  function renderBulk() {
    var n = Object.keys(S.selected).length;
    $('#bulk').classList.toggle('hidden', !n);
    $('#bulkText').textContent = 'محدد ' + n + ' تقرير';
  }
  $('#bulkClear').addEventListener('click', function () { S.selected = {}; renderReports(); });
  $('#bulkApprove').addEventListener('click', function () {
    var ids = Object.keys(S.selected), btn = this;
    UI.busy(btn, true);
    Api.approveMany(ids).then(function (res) {
      UI.busy(btn, false);
      if (!res || !res.ok) { UI.toast((res && res.message) || 'تعذر الاعتماد', 'bad'); return; }
      S.selected = {};
      UI.toast('اعتمدنا ' + res.count + ' تقرير', 'ok');
      refresh();
    });
  });

  // تصدير CSV (يفتح في Excel بالعربي، ومحمي من حقن المعادلات)
  $('#exportBtn').addEventListener('click', function () {
    var list = filtered();
    if (!list.length) { UI.toast('ما فيه شي للتصدير', 'bad'); return; }
    var cell = function (v) {
      var s = v == null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    var head = ['رقم التقرير', 'النوع', 'من', 'إلى', 'الرقم الوظيفي', 'الاسم', 'القسم', 'الإنجاز', 'الخطة', 'العوائق', 'الساعات', 'نسبة الإنجاز', 'الحالة', 'ملاحظة الإدارة', 'وقت الإرسال', 'عدد المرفقات'];
    var lines = [head.map(cell).join(',')].concat(list.map(function (r) {
      return [r.ref, U.KIND[r.kind], r.periodStart, r.periodEnd, r.empNo, r.name, r.dept, r.done, r.next, r.blockers,
              r.hours, r.progress, U.STATUS[r.status], r.note, U.stamp(r.submittedAt), r.files.length].map(cell).join(',');
    }));
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'reports-' + S.filter.from + '-to-' + S.filter.to + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  });

  /* ---------- تفاصيل التقرير ---------- */
  var drawer = null;
  function closeDrawer() {
    if (!drawer) return;
    var d = drawer; drawer = null;
    d.back.classList.remove('in'); d.el.classList.remove('in');
    document.removeEventListener('keydown', d.onKey);
    document.body.classList.remove('locked');
    setTimeout(function () { d.back.remove(); d.el.remove(); }, 250);
  }

  function openReport(id, list) {
    var r = S.reports.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    var idx = list.map(function (x) { return x.id; }).indexOf(id);
    var emp = staffBy(r.empNo);
    var html =
      '<div class="drawer-head"><div class="grow"><div class="row gap-s wrap"><h3>' + U.esc(r.name) + '</h3><span class="chip ' + r.status + '">' + U.STATUS[r.status] + '</span></div>' +
      '<div class="faint" style="font-size:13px"><span class="num">' + U.esc(r.empNo) + '</span> · ' + U.esc(r.dept || '—') + ' · تقرير ' + U.KIND[r.kind] + ' · ' + U.esc(U.period(r)) + '</div></div>' +
      (idx >= 0 ? '<button class="btn plain sm" data-nav="-1" ' + (idx <= 0 ? 'disabled' : '') + ' title="السابق">→</button><button class="btn plain sm" data-nav="1" ' + (idx >= list.length - 1 ? 'disabled' : '') + ' title="التالي">←</button>' : '') +
      '<button class="btn plain sm" data-x aria-label="إغلاق">✕</button></div>' +
      '<div class="drawer-body">' +
        '<h4>الإنجاز</h4><div class="body">' + U.esc(r.done) + '</div>' +
        (r.next ? '<h4>الخطة الجاية</h4><div class="body">' + U.esc(r.next) + '</div>' : '') +
        (r.blockers ? '<h4>العوائق</h4><div class="body blk">' + U.esc(r.blockers) + '</div>' : '') +
        '<div class="facts"><div><span>الساعات</span><b>' + (r.hours == null ? '—' : r.hours) + '</b></div><div><span>الإنجاز</span><b>' + (r.progress == null ? '—' : r.progress + '%') + '</b></div><div><span>رقم التقرير</span><b>' + U.esc(r.ref) + '</b></div></div>' +
        (r.files.length ? '<h4>المرفقات</h4>' + r.files.map(function (f, i) {
          return '<div class="att"><span class="ext">' + U.esc((f.name.split('.').pop() || '').slice(0, 4)) + '</span><span class="nm">' + U.esc(f.name) + '</span><span class="faint num">' + U.size(f.size) + '</span>' +
            '<button class="btn ghost sm" data-file="' + i + '">فتح</button></div>';
        }).join('') : '') +
        '<div class="timeline"><span>أُرسل ' + U.esc(U.stamp(r.submittedAt)) + (r.revision > 1 ? ' · بعد ' + (r.revision - 1) + ' تعديل' : '') + '</span>' +
          (r.reviewedAt ? '<span>' + (r.status === 'approved' ? 'اعتمده ' : 'راجعه ') + U.esc(r.reviewedBy || '') + ' · ' + U.esc(U.stamp(r.reviewedAt)) + '</span>' : '') + '</div>' +
        (r.status === 'returned' && emp && emp.phone ? '<a class="btn wa sm notify" target="_blank" rel="noopener noreferrer" href="' +
          U.esc(U.waLink(emp.phone, 'السلام عليكم ' + emp.name.split(' ')[0] + '، رجّعنا لك تقرير ' + U.period(r) + ' (' + r.ref + ') بملاحظة:\n' + r.note + '\n\nعدّله من هنا: ' + siteUrl())) +
          '">إبلاغه على واتساب</a>' : '') +
      '</div>' +
      '<div class="drawer-foot stack">' +
        (r.status !== 'approved'
          ? '<textarea class="textarea" id="dNote" rows="2" maxlength="1000" placeholder="ملاحظة للموظف (مطلوبة عند الإرجاع)" style="min-height:64px">' + U.esc(r.status === 'returned' ? r.note : '') + '</textarea>' +
            '<div class="row gap"><button class="btn ok grow" data-act="approved">اعتماد</button><button class="btn ghost grow" data-act="returned">إرجاع للتعديل</button>' +
            '<button class="btn plain sm" data-del title="حذف التقرير">حذف</button></div>'
          : '<div class="row between gap"><span class="muted" style="font-size:13px">معتمد. الموظف ما يقدر يعدّله.</span><div class="row gap"><button class="btn ghost sm" data-act="pending">إلغاء الاعتماد</button><button class="btn plain sm" data-del>حذف</button></div></div>') +
      '</div>';

    var fresh = !drawer;
    if (fresh) {
      var back = document.createElement('div'); back.className = 'drawer-back';
      var el = document.createElement('aside'); el.className = 'drawer'; el.setAttribute('role', 'dialog');
      document.body.appendChild(back); document.body.appendChild(el);
      back.addEventListener('click', closeDrawer);
      drawer = { back: back, el: el };
      document.body.classList.add('locked');
      requestAnimationFrame(function () { back.classList.add('in'); el.classList.add('in'); });
    } else document.removeEventListener('keydown', drawer.onKey);
    drawer.el.innerHTML = html;
    drawer.onKey = function (e) {
      if (e.target.matches('textarea,input')) return;
      if (e.key === 'Escape') closeDrawer();
      if (e.key === 'ArrowLeft' && idx >= 0 && idx < list.length - 1) openReport(list[idx + 1].id, list);
      if (e.key === 'ArrowRight' && idx > 0) openReport(list[idx - 1].id, list);
    };
    document.addEventListener('keydown', drawer.onKey);

    var el2 = drawer.el;
    $('[data-x]', el2).addEventListener('click', closeDrawer);
    $$('[data-nav]', el2).forEach(function (b) { b.addEventListener('click', function () { openReport(list[idx + Number(b.dataset.nav)].id, list); }); });
    $$('[data-file]', el2).forEach(function (b) {
      b.addEventListener('click', function () {
        var f = r.files[+b.dataset.file];
        var win = window.open('', '_blank');
        if (win) win.opener = null;
        UI.busy(b, true);
        Api.fileUrl(f.path).then(function (url) {
          UI.busy(b, false);
          if (!url || typeof url !== 'string') { if (win) win.close(); UI.toast((url && url.message) || 'تعذر فتح الملف', 'bad'); return; }
          if (win) win.location = url; else location.href = url;
        });
      });
    });
    $$('[data-act]', el2).forEach(function (b) {
      b.addEventListener('click', function () {
        var dec = b.dataset.act, note = $('#dNote') ? $('#dNote').value.trim() : '';
        if (dec === 'returned' && note.length < 3) { $('#dNote').focus(); UI.toast('اكتب للموظف وش المطلوب تعديله', 'bad'); return; }
        UI.busy(b, true);
        Api.review(r.id, dec, dec === 'approved' ? note : note).then(function (res) {
          UI.busy(b, false);
          if (!res || !res.ok) { UI.toast((res && res.message) || 'تعذر الحفظ', 'bad'); return; }
          r.status = dec; r.note = note; r.reviewedAt = new Date().toISOString();
          UI.toast(dec === 'approved' ? 'تم الاعتماد' : dec === 'returned' ? 'رجع للموظف. يشوف ملاحظتك أول ما يدخل' : 'رجع لقائمة المراجعة', 'ok');
          var next = idx >= 0 && dec === 'approved' ? list.slice(idx + 1).filter(function (x) { return x.status === 'pending'; })[0] : null;
          refresh().then(function () {
            if (next) openReport(next.id, S.view.some(function (x) { return x.id === next.id; }) ? S.view : list);
            else closeDrawer();
          });
        });
      });
    });
    var del = $('[data-del]', el2);
    if (del) del.addEventListener('click', function () {
      UI.confirm('حذف التقرير ' + r.ref, 'بينحذف التقرير ومرفقاته نهائياً، والموظف يقدر يرسل تقرير جديد لنفس الفترة.', 'حذف نهائي', true).then(function (ok) {
        if (!ok) return;
        Api.deleteReport(r.id).then(function (res) {
          if (!res || !res.ok) { UI.toast((res && res.message) || 'تعذر الحذف', 'bad'); return; }
          UI.toast('انحذف التقرير'); closeDrawer(); refresh();
        });
      });
    });
  }

  /* ============================ الموظفين ============================ */

  function workdaysBetween(from, to) { var n = 0, d = from; while (d <= to) { if (isWorkday(d)) n++; d = U.addDays(d, 1); } return n; }
  function siteUrl() { return (S.settings && S.settings.site_url) || (location.origin + location.pathname.replace(/admin\.html$/, '')); }
  function companyName() { return (S.settings && S.settings.company_name) || 'مرصد'; }

  // فلترة الموظفين
  S.people = { status: '', dept: '', view: U.store.get('mirsad-people-view', 'table') };

  function staffRate(s) {
    var from = U.addDays(S.today, -29);
    var start = s.createdAt && String(s.createdAt).slice(0, 10) > from ? String(s.createdAt).slice(0, 10) : from;
    var wd = workdaysBetween(start, S.today);
    var n = S.reports.filter(function (r) { return r.empNo === s.empNo && r.kind === 'daily' && r.periodStart >= start && isWorkday(r.periodStart); }).length;
    return { wd: wd, n: n, p: wd ? Math.min(100, Math.round(n / wd * 100)) : 0 };
  }
  function rateBar(s, rt) {
    return s.active && rt.wd ? '<div class="rate"><div class="track"><i class="' + (rt.p >= 80 ? '' : rt.p >= 50 ? 'mid' : 'low') + '" style="width:' + rt.p + '%"></i></div><span class="num">' + rt.p + '%</span></div>' : '<span class="faint">—</span>';
  }
  function staffChips(s) {
    return (s.active ? '' : ' <span class="chip plain">موقوف</span>') + (s.lockedMin > 0 ? ' <span class="chip missing plain">مقفل ' + s.lockedMin + ' د</span>' : '');
  }

  function renderStaff() {
    var q = norm($('#pQ').value.trim()), P = S.people;
    var act = S.staff.filter(function (s) { return s.active; });
    var list = S.staff.filter(function (s) {
      if (P.status === 'active' && !s.active) return false;
      if (P.status === 'off' && s.active) return false;
      if (P.status === 'nototp' && (s.totp || !s.active)) return false;
      if (P.dept && s.dept !== P.dept) return false;
      return !q || norm([s.empNo, s.name, s.username, s.dept, s.title, s.phone, U.phoneLocal(s.phone)].join(' ')).indexOf(q) >= 0;
    });
    $('#peopleCount').textContent = S.staff.length + ' موظف · ' + act.length + ' نشط';
    $('#staffEmpty').classList.toggle('hidden', S.staff.length > 0);

    // المؤشرات
    var rates = act.map(staffRate).filter(function (r) { return r.wd; });
    var avg = rates.length ? Math.round(rates.reduce(function (a, r) { return a + r.p; }, 0) / rates.length) : null;
    var linked = act.filter(function (s) { return s.totp; }).length;
    var sentToday = dailyOn(S.today), nToday = act.filter(function (s) { return sentToday[s.empNo]; }).length;
    $('#peopleKpis').innerHTML =
      '<div class="kpi"><span>الموظفين النشطين</span><b>' + act.length + '<small> / ' + S.staff.length + '</small></b></div>' +
      '<div class="kpi"><span>أرسلوا تقرير اليوم</span><b>' + nToday + '<small> / ' + act.length + '</small></b><div class="meter"><i style="width:' + (act.length ? Math.round(nToday / act.length * 100) : 0) + '%"></i></div></div>' +
      '<div class="kpi' + (avg != null && avg < 60 ? ' warn' : '') + '"><span>متوسط الالتزام · 30 يوم</span><b>' + (avg == null ? '—' : avg + '<small>%</small>') + '</b></div>' +
      '<div class="kpi link' + (linked < act.length ? ' warn' : '') + '" data-pfilter="nototp"><span>ربطوا تطبيق المصادقة</span><b>' + linked + '<small> / ' + act.length + '</small></b></div>';
    $$('#peopleKpis [data-pfilter]').forEach(function (k) { k.addEventListener('click', function () { setPeopleStatus(k.dataset.pfilter); }); });

    // الأقسام
    var depts = {}; S.staff.forEach(function (s) { if (s.dept) depts[s.dept] = (depts[s.dept] || 0) + 1; });
    $('#pDept').innerHTML = '<option value="">كل الأقسام</option>' + Object.keys(depts).sort().map(function (d) {
      return '<option value="' + U.esc(d) + '"' + (d === P.dept ? ' selected' : '') + '>' + U.esc(d) + ' (' + depts[d] + ')</option>';
    }).join('');

    var cards = P.view === 'cards';
    $$('#pView button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === P.view); });
    $('#staffTableCard').classList.toggle('hidden', cards);
    $('#staffCards').classList.toggle('hidden', !cards);
    $('#pNone').classList.toggle('hidden', !(S.staff.length && !list.length));

    if (cards) {
      $('#staffCards').innerHTML = list.map(function (s) {
        var rt = staffRate(s);
        return '<article class="p-card card' + (s.active ? '' : ' off') + '" data-emp="' + U.esc(s.empNo) + '" tabindex="0">' +
          '<div class="p-top"><span class="avatar lg">' + U.esc(initials(s.name)) + '</span>' +
          '<div class="grow"><b>' + U.esc(s.name) + '</b><small>' + U.esc(s.title || '—') + '</small></div></div>' +
          '<div class="p-tags"><span class="chip plain">' + U.esc(s.dept || 'بدون قسم') + '</span>' + staffChips(s) +
          (s.totp ? '' : ' <span class="chip plain warn-chip">ما ربط التطبيق</span>') + '</div>' +
          '<div class="p-rate"><span class="faint">الالتزام</span>' + rateBar(s, rt) + '</div>' +
          '<div class="p-foot"><span class="num faint">' + U.esc(s.empNo) + ' · ' + U.esc(s.username) + '</span><span class="faint">' + (s.lastLogin ? U.esc(U.relative(s.lastLogin)) : 'ما دخل') + '</span></div></article>';
      }).join('');
      $$('#staffCards .p-card').forEach(function (c) {
        c.addEventListener('click', function () { openStaff(c.dataset.emp); });
        c.addEventListener('keydown', function (e) { if (e.key === 'Enter') openStaff(c.dataset.emp); });
      });
      return;
    }

    $('#staffTable tbody').innerHTML = list.map(function (s) {
      var rt = staffRate(s);
      return '<tr class="click' + (s.active ? '' : ' off') + '" data-emp="' + U.esc(s.empNo) + '">' +
        '<td class="who"><div class="row gap"><span class="avatar">' + U.esc(initials(s.name)) + '</span><div><b>' + U.esc(s.name) + staffChips(s) + '</b>' +
          '<small><span class="num">' + U.esc(s.empNo) + '</span> · <span class="num" dir="ltr">' + U.esc(s.username) + '</span>' + (s.title ? ' · ' + U.esc(s.title) : '') + '</small></div></div></td>' +
        '<td class="hide-sm">' + U.esc(s.dept || '—') + '</td>' +
        '<td class="hide-md">' + (s.totp ? '<span class="chip approved plain">مربوط</span>' : '<span class="chip plain">ما ربط للحين</span>') + '</td>' +
        '<td class="hide-sm faint" style="font-size:12.5px">' + (s.lastLogin ? U.esc(U.relative(s.lastLogin)) : 'ما دخل') + '</td>' +
        '<td>' + rateBar(s, rt) + '</td>' +
        '<td class="acts"><div class="menu"><button class="btn plain sm" data-menu aria-label="خيارات">⋯</button><div class="menu-list">' + menuItems(s) + '</div></div></td></tr>';
    }).join('');
    $$('#staffTable tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('.menu')) return;
        openStaff(tr.dataset.emp);
      });
    });
    $$('#staffTable [data-menu]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var m = b.parentNode, open = m.classList.contains('open');
        closeMenus();
        if (!open) { m.classList.add('open'); placeMenu(b, m.querySelector('.menu-list')); }
      });
    });
    $$('#staffTable [data-a]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        b.closest('.menu').classList.remove('open');
        staffAction(b.dataset.a, staffBy(b.closest('tr').dataset.emp));
      });
    });
  }
  function menuItems(s) {
    return '<button data-a="profile">الملف الشخصي</button>' +
      '<button data-a="edit">تعديل البيانات</button>' +
      '<button data-a="reports">عرض تقاريره</button>' +
      '<button data-a="reset">كلمة مرور جديدة</button>' +
      (s.totp ? '<button data-a="totp">إعادة ربط تطبيق المصادقة</button>' : '') +
      (s.lockedMin > 0 ? '<button data-a="unlock">فك الإيقاف المؤقت</button>' : '') +
      '<button data-a="signout">إنهاء جلساته المفتوحة</button>' +
      '<button data-a="delete" class="danger">حذف الموظف</button>';
  }
  function setPeopleStatus(v) {
    S.people.status = v;
    $$('#pStatus button').forEach(function (x) { x.classList.toggle('on', x.dataset.v === v); });
    renderStaff();
  }
  $$('#pStatus button').forEach(function (b) { b.addEventListener('click', function () { setPeopleStatus(b.dataset.v); }); });
  $('#pDept').addEventListener('change', function () { S.people.dept = this.value; renderStaff(); });
  $$('#pView button').forEach(function (b) {
    b.addEventListener('click', function () { S.people.view = b.dataset.v; U.store.set('mirsad-people-view', b.dataset.v); renderStaff(); });
  });

  /* ---------- الملف الشخصي للموظف ---------- */
  function ensureDrawer() {
    if (drawer) { document.removeEventListener('keydown', drawer.onKey); return drawer; }
    var back = document.createElement('div'); back.className = 'drawer-back';
    var el = document.createElement('aside'); el.className = 'drawer'; el.setAttribute('role', 'dialog');
    document.body.appendChild(back); document.body.appendChild(el);
    back.addEventListener('click', closeDrawer);
    drawer = { back: back, el: el };
    document.body.classList.add('locked');
    requestAnimationFrame(function () { back.classList.add('in'); el.classList.add('in'); });
    return drawer;
  }

  function openStaff(empNo) {
    var s = staffBy(empNo);
    if (!s) return;
    var rt = staffRate(s);
    var mine = S.reports.filter(function (r) { return r.empNo === s.empNo; });
    var month = S.today.slice(0, 7);
    var inMonth = mine.filter(function (r) { return String(r.periodStart).slice(0, 7) === month; }).length;
    // آخر 30 يوم: مربع لكل يوم عمل
    var strip = '', d = U.addDays(S.today, -29), daily = {};
    mine.forEach(function (r) { if (r.kind === 'daily') daily[r.periodStart] = r; });
    for (; d <= S.today; d = U.addDays(d, 1)) {
      if (!isWorkday(d)) continue;
      var r = daily[d], cls = r ? r.status : (s.createdAt && d < String(s.createdAt).slice(0, 10) ? 'na' : d === S.today ? 'na' : 'missing');
      strip += '<i class="' + cls + '" title="' + U.esc(U.longDate(d) + ' · ' + (r ? U.STATUS[r.status] : 'ما أرسل')) + '"' + (r ? ' data-rid="' + U.esc(r.id) + '"' : '') + '></i>';
    }
    var info = [
      ['الرقم الوظيفي', '<span class="num">' + U.esc(s.empNo) + '</span>'],
      ['اسم المستخدم', '<span class="num">' + U.esc(s.username) + '</span>'],
      ['القسم', U.esc(s.dept || '—')], ['المسمى الوظيفي', U.esc(s.title || '—')],
      ['الجوال', s.phone ? '<span class="num">' + U.esc(U.phoneLocal(s.phone)) + '</span>' : '—'],
      ['تطبيق المصادقة', s.totp ? '<span class="chip approved plain">مربوط</span>' : '<span class="chip plain">ما ربط للحين</span>'],
      ['كلمة المرور', s.passChangedAt ? 'آخر تغيير ' + U.esc(U.relative(s.passChangedAt)) : '—'],
      ['أُضيف', s.createdAt ? U.esc(U.longDate(String(s.createdAt).slice(0, 10))) : '—']
    ];
    var recent = mine.slice(0, 8);
    var html =
      '<div class="drawer-head"><span class="avatar xl">' + U.esc(initials(s.name)) + '</span><div class="grow"><h3>' + U.esc(s.name) + '</h3>' +
        '<div class="faint" style="font-size:13px">' + U.esc([s.title, s.dept].filter(Boolean).join(' · ') || '—') + '</div>' +
        '<div class="row gap-s wrap" style="margin-top:6px">' + (s.active ? '<span class="chip approved">نشط</span>' : '<span class="chip plain">موقوف</span>') + staffChips(s).replace(' <span class="chip plain">موقوف</span>', '') + '</div></div>' +
        '<button class="btn plain sm" data-x aria-label="إغلاق">✕</button></div>' +
      '<div class="drawer-body">' +
        '<div class="facts" style="margin-top:0"><div><span>الالتزام · 30 يوم</span><b>' + (rt.wd ? rt.p + '%' : '—') + '</b></div><div><span>تقارير هذا الشهر</span><b>' + inMonth + '</b></div><div><span>آخر دخول</span><b style="font-family:var(--font);font-size:13.5px">' + (s.lastLogin ? U.esc(U.relative(s.lastLogin)) : 'ما دخل') + '</b></div></div>' +
        '<h4>آخر 30 يوم</h4><div class="strip">' + strip + '</div>' +
        '<div class="cal-legend"><span><i class="k approved"></i>معتمد</span><span><i class="k pending"></i>قيد المراجعة</span><span><i class="k returned"></i>تعديل</span><span><i class="k missing"></i>ما أرسل</span></div>' +
        '<h4>البيانات</h4><dl class="info">' + info.map(function (x) { return '<div><dt>' + x[0] + '</dt><dd>' + x[1] + '</dd></div>'; }).join('') + '</dl>' +
        '<h4>آخر التقارير</h4>' + (recent.length ? '<ul class="mini-list p-reports">' + recent.map(function (r) {
          return '<li class="clickable" data-rid="' + U.esc(r.id) + '"><div class="t"><b>' + U.esc(U.period(r)) + '</b><small>' + U.KIND[r.kind] + ' · <span class="num">' + U.esc(r.ref) + '</span></small></div><span class="chip ' + r.status + '">' + U.STATUS[r.status] + '</span></li>';
        }).join('') + '</ul>' : '<p class="faint">ما أرسل تقارير في آخر 60 يوم.</p>') +
      '</div>' +
      '<div class="drawer-foot"><div class="row gap wrap">' +
        '<button class="btn primary" data-pa="edit">تعديل البيانات</button>' +
        '<button class="btn ghost" data-pa="reset">كلمة مرور جديدة</button>' +
        (s.phone ? '<a class="btn wa" target="_blank" rel="noopener noreferrer" href="' + U.esc(U.waLink(s.phone, 'السلام عليكم ' + s.name.split(' ')[0] + '،\n')) + '">واتساب</a>' : '') +
        '<div class="menu"><button class="btn plain" data-menu>المزيد ⋯</button><div class="menu-list">' +
          (s.totp ? '<button data-a="totp">إعادة ربط تطبيق المصادقة</button>' : '') +
          (s.lockedMin > 0 ? '<button data-a="unlock">فك الإيقاف المؤقت</button>' : '') +
          '<button data-a="reports">كل تقاريره</button>' +
          '<button data-a="signout">إنهاء جلساته المفتوحة</button>' +
          '<button data-a="delete" class="danger">حذف الموظف</button></div></div>' +
      '</div></div>';

    var dr = ensureDrawer();
    dr.el.innerHTML = html;
    dr.onKey = function (e) { if (e.key === 'Escape') closeDrawer(); };
    document.addEventListener('keydown', dr.onKey);
    var el = dr.el;
    $('[data-x]', el).addEventListener('click', closeDrawer);
    $$('[data-rid]', el).forEach(function (x) { x.addEventListener('click', function () { openReport(x.dataset.rid, mine); }); });
    $$('[data-pa]', el).forEach(function (b) { b.addEventListener('click', function () { closeDrawer(); staffAction(b.dataset.pa, s); }); });
    var mb = $('[data-menu]', el);
    mb.addEventListener('click', function (e) {
      e.stopPropagation();
      var m = mb.parentNode, open = m.classList.contains('open');
      closeMenus();
      if (!open) { m.classList.add('open'); placeMenu(mb, m.querySelector('.menu-list')); }
    });
    $$('.menu [data-a]', el).forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); closeMenus(); closeDrawer(); staffAction(b.dataset.a, s); });
    });
  }

  function staffBy(empNo) { return S.staff.filter(function (s) { return s.empNo === empNo; })[0]; }

  // القائمة تطلع فوق الجدول، وتنفتح لفوق لو ما في مكان تحت
  function placeMenu(btn, list) {
    var r = btn.getBoundingClientRect(), h = list.offsetHeight, w = list.offsetWidth, gap = 4;
    var top = r.bottom + gap;
    if (top + h > window.innerHeight - 8 && r.top - gap - h > 8) top = r.top - gap - h;
    var left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    list.style.top = top + 'px';
    list.style.left = left + 'px';
  }
  function closeMenus() { $$('.menu.open').forEach(function (x) { x.classList.remove('open'); }); }
  document.addEventListener('click', closeMenus);
  window.addEventListener('resize', closeMenus);
  document.addEventListener('scroll', closeMenus, true);
  $('#pQ').addEventListener('input', renderStaff);
  $('#addStaffBtn').addEventListener('click', function () { staffForm(null); });

  function staffAction(a, s) {
    if (!s) return;
    if (a === 'profile') return openStaff(s.empNo);
    if (a === 'edit') return staffForm(s);
    if (a === 'reports') { $('#fQ').value = s.empNo; S.filter.q = s.empNo; setStatusFilter(''); location.hash = '#reports'; return; }
    if (a === 'unlock') return Api.unlock(s.empNo).then(function (r) { UI.toast(r && r.ok ? 'انفك الإيقاف' : (r && r.message) || 'تعذر', r && r.ok ? 'ok' : 'bad'); refresh(); });
    if (a === 'signout') return Api.signOutStaff(s.empNo).then(function (r) { UI.toast(r && r.ok ? 'انتهت ' + (r.count || 0) + ' جلسة' : (r && r.message) || 'تعذر', r && r.ok ? 'ok' : 'bad'); });
    if (a === 'totp') {
      return UI.confirm('إعادة ربط تطبيق المصادقة لـ ' + s.name,
        'استخدمها لو الموظف غيّر جواله أو حذف التطبيق. الرمز القديم يوقف، وأول ما يدخل بكلمة مروره يطلع له رمز QR جديد يصوّره. لو هو داخل الحين بيطلع من حسابه.', 'إعادة الربط').then(function (ok) {
        if (!ok) return;
        Api.resetTotp(s.empNo).then(function (r) {
          if (!r || !r.ok) return UI.toast((r && r.message) || 'تعذر', 'bad');
          UI.toast('تم. أول ما يدخل يربط التطبيق من جديد', 'ok');
          refresh();
        });
      });
    }
    if (a === 'reset') {
      return UI.confirm('كلمة مرور جديدة لـ ' + s.name, 'بنولّد كلمة مرور جديدة، والقديمة ما تشتغل بعدها. لو الموظف داخل الحين، بيطلع من حسابه.', 'توليد').then(function (ok) {
        if (!ok) return;
        Api.resetPassword(s.empNo).then(function (r) {
          if (!r || !r.ok) return UI.toast((r && r.message) || 'تعذر', 'bad');
          showCredentials(r.staff || s, r.password, 'كلمة المرور الجديدة');
          refresh();
        });
      });
    }
    if (a === 'delete') {
      return UI.confirm('حذف ' + s.name, 'بينحذف الموظف وما يقدر يدخل. تقاريره السابقة تبقى محفوظة. لو تبي توقفه مؤقتاً استخدم "إيقاف" من التعديل.', 'حذف', true).then(function (ok) {
        if (!ok) return;
        Api.deleteStaff(s.empNo).then(function (r) { if (!r || !r.ok) return UI.toast((r && r.message) || 'تعذر الحذف', 'bad'); UI.toast('انحذف الموظف'); refresh(); });
      });
    }
  }

  // بيانات الدخول بعد الإضافة أو تغيير كلمة المرور: تظهر مرة وحدة، والنظام ما يحفظها بشكل مقروء
  function credText(s, pass) {
    return 'السلام عليكم ' + String(s.name || '').split(' ')[0] + '،\n' +
      'هذي بيانات دخولك لبوابة تقارير ' + companyName() + ':\n\n' +
      'الرابط: ' + siteUrl() + '\n' +
      'اسم المستخدم: ' + s.username + '\n' +
      'كلمة المرور: ' + pass + '\n\n' +
      'قبل أول دخول نزّل تطبيق Google Authenticator في جوالك (مجاني). بعد كلمة المرور يطلع لك رمز QR صوّره بالتطبيق، وبعدها كل دخول تكتب الرمز اللي يطلع في التطبيق.\n' +
      'لا تعطي كلمة المرور أو الرمز لأي أحد.';
  }
  function showCredentials(s, pass, title) {
    var m = UI.modal(
      '<h3>' + U.esc(title || 'بيانات الدخول') + '</h3>' +
      '<p class="muted">انسخها أو أرسلها للموظف الحين. كلمة المرور محفوظة مشفّرة، فما تقدر تشوفها مرة ثانية (تقدر تولّد وحدة جديدة أي وقت).</p>' +
      '<div class="cred">' +
        '<div><span>الموظف</span><b>' + U.esc(s.name) + '</b></div>' +
        '<div><span>اسم المستخدم</span><b class="num" dir="ltr">' + U.esc(s.username) + '</b></div>' +
        '<div><span>كلمة المرور</span><b class="num pass" dir="ltr">' + U.esc(pass) + '</b></div>' +
        (s.phone ? '<div><span>الجوال</span><b class="num" dir="ltr">' + U.esc(U.phoneLocal(s.phone)) + '</b></div>' : '') +
      '</div>' +
      '<div class="row end gap wrap">' +
        '<button class="btn ghost" id="credCopy">نسخ</button>' +
        (s.phone ? '<a class="btn wa" id="credWa" target="_blank" rel="noopener noreferrer" href="' + U.esc(U.waLink(s.phone, credText(s, pass))) + '">إرسال له على واتساب</a>' : '') +
        '<button class="btn primary" data-close>تم</button>' +
      '</div>', { noFocus: true });
    $('#credCopy', m.el).addEventListener('click', function () {
      U.copy(credText(s, pass)).then(function (ok) { UI.toast(ok ? 'تم النسخ' : 'ما قدرنا ننسخ. حدد النص وانسخه يدوي', ok ? 'ok' : 'bad'); });
    });
  }

  function staffForm(s) {
    var depts = {}; S.staff.forEach(function (x) { if (x.dept) depts[x.dept] = 1; });
    var m = UI.modal(
      '<h3>' + (s ? 'تعديل بيانات الموظف' : 'إضافة موظف') + '</h3>' +
      '<form class="stack" id="sf" novalidate autocomplete="off"><div class="form-grid">' +
        '<label class="field"><span>الاسم</span><input class="input" id="sfName" maxlength="80" value="' + U.esc(s ? s.name : '') + '"></label>' +
        '<label class="field"><span>الرقم الوظيفي <small>2 إلى 8 أرقام</small></span><input class="input ltr num" id="sfNo" inputmode="numeric" maxlength="8" value="' + U.esc(s ? s.empNo : '') + '"></label>' +
        '<label class="field"><span>القسم</span><input class="input" id="sfDept" maxlength="60" list="deptList" value="' + U.esc(s ? s.dept : '') + '"></label>' +
        '<label class="field"><span>المسمى الوظيفي</span><input class="input" id="sfTitle" maxlength="60" value="' + U.esc(s ? s.title : '') + '"></label>' +
      '</div>' +
      '<datalist id="deptList">' + Object.keys(depts).map(function (d) { return '<option value="' + U.esc(d) + '">'; }).join('') + '</datalist>' +
      '<label class="field"><span>الجوال <small>اختياري، عشان ترسل له بيانات الدخول والتذكير على واتساب</small></span><input class="input ltr num" id="sfPhone" inputmode="tel" dir="ltr" maxlength="20" placeholder="05XXXXXXXX" value="' + U.esc(s ? U.phoneLocal(s.phone).replace(/ /g, '') : '') + '"></label>' +
      '<div class="cred-box stack">' +
        '<b class="cred-title">بيانات الدخول</b>' +
        '<label class="field"><span>اسم المستخدم <small>حروف إنجليزية وأرقام و . _ -</small></span><input class="input ltr" id="sfUser" dir="ltr" maxlength="32" autocapitalize="none" spellcheck="false" placeholder="مثال: sara.q" value="' + U.esc(s ? s.username : '') + '"></label>' +
        '<div class="field"><label for="sfPass">كلمة المرور ' + (s ? '<small>اتركها فاضية لو ما تبي تغيّرها</small>' : '<small>8 أحرف على الأقل، حروف وأرقام</small>') + '</label>' +
          '<div class="row gap-s"><input class="input ltr num grow" id="sfPass" dir="ltr" maxlength="64" autocomplete="new-password" spellcheck="false" value="' + (s ? '' : U.esc(U.genPassword())) + '">' +
          '<button type="button" class="btn ghost sm" id="sfGen" title="توليد كلمة مرور قوية">توليد</button></div></div>' +
      '</div>' +
      '<label class="switch"><input type="checkbox" id="sfActive"' + (!s || s.active ? ' checked' : '') + '> الحساب نشط ويقدر يدخل</label>' +
      '<p class="form-msg" id="sfMsg"></p>' +
      '<div class="row ' + (s ? 'between' : 'end') + ' gap sf-foot">' +
        (s ? '<button type="button" class="btn plain del-staff" id="sfDel">حذف الموظف</button>' : '') +
        '<div class="row gap"><button type="button" class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="sfSave" type="submit">حفظ</button></div></div></form>');

    if (s) $('#sfDel', m.el).addEventListener('click', function () { m.close(); staffAction('delete', s); });
    $('#sfGen', m.el).addEventListener('click', function () { var p = $('#sfPass', m.el); p.value = U.genPassword(); p.focus(); p.select(); });
    $('#sfNo', m.el).addEventListener('input', function () { var v = U.digits(this.value).slice(0, 8); if (v !== this.value) this.value = v; });
    $('#sfUser', m.el).addEventListener('input', function () { var v = this.value.toLowerCase().replace(/\s+/g, ''); if (v !== this.value) this.value = v; });
    // اقتراح اسم مستخدم من الرقم الوظيفي لو الحقل فاضي
    if (!s) $('#sfNo', m.el).addEventListener('input', function () { $('#sfUser', m.el).placeholder = this.value ? 'u' + this.value : 'مثال: sara.q'; });

    $('#sf', m.el).addEventListener('submit', function (e) {
      e.preventDefault();
      var msg = $('#sfMsg', m.el);
      var row = {
        empNo: U.digits($('#sfNo', m.el).value), name: $('#sfName', m.el).value.trim().replace(/\s+/g, ' '),
        dept: $('#sfDept', m.el).value.trim(), title: $('#sfTitle', m.el).value.trim(),
        phone: U.phone($('#sfPhone', m.el).value), username: ($('#sfUser', m.el).value.trim() || (s ? '' : /^u\d+$/.test($('#sfUser', m.el).placeholder) ? $('#sfUser', m.el).placeholder : '')).toLowerCase(),
        password: $('#sfPass', m.el).value, active: $('#sfActive', m.el).checked
      };
      if (row.name.length < 2) { msg.textContent = 'اكتب اسم الموظف'; return; }
      if (!/^\d{2,8}$/.test(row.empNo)) { msg.textContent = 'الرقم الوظيفي من 2 إلى 8 أرقام'; return; }
      if (row.phone && !U.phoneOk(row.phone)) { msg.textContent = 'رقم الجوال غير صحيح. اكتبه مثل 0501234567، أو اتركه فاضي'; return; }
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(row.username)) { msg.textContent = 'اسم المستخدم من 3 إلى 32: حروف إنجليزية وأرقام و . _ -'; return; }
      if (!s && !row.password) { msg.textContent = 'اكتب كلمة المرور أو اضغط توليد'; return; }
      if (row.password && (row.password.length < 8 || !/\d/.test(row.password) || !/\D/.test(row.password))) { msg.textContent = 'كلمة المرور 8 أحرف على الأقل، فيها حروف وأرقام'; return; }
      if (row.password && row.password.toLowerCase().indexOf(row.username) >= 0) { msg.textContent = 'كلمة المرور لازم ما تحتوي اسم المستخدم'; return; }
      var btn = $('#sfSave', m.el);
      UI.busy(btn, true);
      Api.saveStaff(row, s ? s.empNo : null).then(function (res) {
        UI.busy(btn, false);
        if (!res || !res.ok) { msg.textContent = (res && res.message) || 'تعذر الحفظ'; return; }
        m.close();
        if (row.password) showCredentials(res.staff, row.password, s ? 'كلمة المرور الجديدة' : 'انضاف ' + res.staff.name);
        else UI.toast('تم حفظ التعديل', 'ok');
        refresh();
      });
    });
  }

  // الاستيراد: نسخ ولصق من Excel
  // الأعمدة: الرقم الوظيفي · الاسم · القسم · المسمى · الجوال · اسم المستخدم · كلمة المرور (اختيارية)
  $('#importBtn').addEventListener('click', function () {
    var m = UI.modal(
      '<h3>استيراد موظفين</h3><p class="muted">انسخ الأعمدة من Excel أو Google Sheets والصقها هنا بهذا الترتيب:<br>' +
      '<b>الرقم الوظيفي · الاسم · القسم · المسمى · الجوال · اسم المستخدم · كلمة المرور</b><br>' +
      'الجوال اختياري (اتركه فاضي لو ما تبيه). ' +
      'كلمة المرور اختيارية: لو تركتها فاضية للموظف الجديد، النظام يولّد له وحدة وتطلع لك بعد الاستيراد. الموظف الموجود تتحدث بياناته وتبقى كلمة مروره.</p>' +
      '<textarea class="textarea paste" id="impText" placeholder="10452&#9;سارة العتيبي&#9;المالية&#9;محاسبة&#9;0501234567&#9;sara.o"></textarea>' +
      '<div id="impPrev"></div><p class="form-msg" id="impMsg"></p>' +
      '<div class="row end gap"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="impGo" disabled>استيراد</button></div>', { wide: true });
    var rows = [];
    $('#impText', m.el).addEventListener('input', function () {
      rows = this.value.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
        var c = l.split(/\t|;|,(?=\S)/).map(function (x) { return x.trim(); });
        var r = { empNo: U.digits(c[0]), name: c[1] || '', dept: c[2] || '', title: c[3] || '', phone: U.phone(c[4] || ''),
                  username: (c[5] || '').toLowerCase(), password: c[6] || '' };
        r.bad = !/^\d{2,8}$/.test(r.empNo) ? 'الرقم الوظيفي' : r.name.length < 2 ? 'الاسم' : r.phone && !U.phoneOk(r.phone) ? 'الجوال'
          : !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(r.username) ? 'اسم المستخدم'
          : r.password && (r.password.length < 8 || !/\d/.test(r.password) || !/\D/.test(r.password) || r.password.toLowerCase().indexOf(r.username) >= 0) ? 'كلمة المرور' : '';
        return r;
      }).filter(function (r, i) { return !(i === 0 && !r.empNo); });   // سطر العناوين
      var good = rows.filter(function (r) { return !r.bad; });
      $('#impPrev', m.el).innerHTML = rows.length ? '<div class="preview-table"><table class="table"><thead><tr><th>الرقم</th><th>الاسم</th><th>القسم</th><th>الجوال</th><th>اسم المستخدم</th><th>كلمة المرور</th><th></th></tr></thead><tbody>' +
        rows.slice(0, 200).map(function (r) {
          return '<tr class="' + (r.bad ? 'bad-row' : '') + '"><td class="num">' + U.esc(r.empNo) + '</td><td>' + U.esc(r.name) + '</td><td>' + U.esc(r.dept) + '</td><td class="num" dir="ltr">' + U.esc(U.phoneLocal(r.phone)) + '</td><td class="num" dir="ltr">' + U.esc(r.username) + '</td><td class="faint">' + (r.password ? '••••••' : 'تلقائية') + '</td><td>' + (r.bad ? U.esc(r.bad) + ' غير صحيح' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div><p class="faint" style="margin-top:8px">' + good.length + ' جاهز · ' + (rows.length - good.length) + ' فيه خطأ</p>' : '';
      $('#impGo', m.el).disabled = !good.length;
    });
    $('#impGo', m.el).addEventListener('click', function () {
      var btn = this, good = rows.filter(function (r) { return !r.bad; }).map(function (r) {
        return { empNo: r.empNo, name: r.name, dept: r.dept, title: r.title, phone: r.phone, username: r.username, password: r.password };
      });
      UI.busy(btn, true);
      Api.importStaff(good).then(function (res) {
        UI.busy(btn, false);
        if (!res || !res.ok) { $('#impMsg', m.el).textContent = (res && res.message) || 'تعذر الاستيراد'; return; }
        m.close();
        refresh();
        showImportResult(res);
      });
    });
  });

  function csvCell(v) { var s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }

  function showImportResult(res) {
    var cred = res.credentials || [], errs = res.errors || [];
    var m = UI.modal(
      '<h3>تم استيراد ' + res.count + ' موظف</h3>' +
      (errs.length ? '<p class="form-msg">' + errs.length + ' ما انضافوا: ' + errs.slice(0, 8).map(function (e) { return 'سطر ' + e.line + ' (' + U.esc(e.message || e.empNo) + ')'; }).join('، ') + '</p>' : '') +
      (cred.length
        ? '<p class="muted">هذي كلمات المرور اللي ولّدها النظام. نزّلها أو أرسلها لكل موظف الحين، لأنها ما تظهر مرة ثانية.</p>' +
          '<div class="preview-table"><table class="table"><thead><tr><th>الموظف</th><th>اسم المستخدم</th><th>كلمة المرور</th><th></th></tr></thead><tbody>' +
          cred.map(function (c) {
            return '<tr><td>' + U.esc(c.name) + '</td><td class="num" dir="ltr">' + U.esc(c.username) + '</td><td class="num" dir="ltr">' + U.esc(c.password) + '</td>' +
              '<td>' + (c.phone ? '<a class="btn wa sm" target="_blank" rel="noopener noreferrer" href="' + U.esc(U.waLink(c.phone, credText(c, c.password))) + '">واتساب</a>' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '') +
      '<div class="row end gap">' + (cred.length ? '<button class="btn ghost" id="credCsv">تنزيل CSV</button>' : '') + '<button class="btn primary" data-close>تم</button></div>', { wide: true, noFocus: true });
    if (cred.length) $('#credCsv', m.el).addEventListener('click', function () {
      var lines = [['الرقم الوظيفي', 'الاسم', 'الجوال', 'اسم المستخدم', 'كلمة المرور'].map(csvCell).join(',')].concat(cred.map(function (c) {
        return [c.empNo, c.name, U.phoneLocal(c.phone), c.username, c.password].map(csvCell).join(',');
      }));
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = 'بيانات-الدخول.csv'; document.body.appendChild(a); a.click(); a.remove();
    });
  }

  /* ============================ السجل ============================ */

  var logRows = [];
  function loadLog() {
    $('#logList').innerHTML = '<li class="empty">جاري التحميل…</li>';
    Api.log().then(function (rows) {
      if (!Array.isArray(rows)) { $('#logList').innerHTML = '<li class="empty">' + U.esc((rows && rows.message) || 'تعذر التحميل') + '</li>'; return; }
      logRows = rows; renderLog();
    });
  }
  function renderLog() {
    var tag = { security: ['أمني', 'missing'], admin: ['إداري', 'pending'] };
    var rows = logRows.filter(function (r) { return !S.logKind || r.kind === S.logKind; });
    $('#logList').innerHTML = rows.length ? rows.map(function (r) {
      var t = tag[r.kind] || ['', ''];
      return '<li><span class="when">' + U.esc(U.stamp(r.at)) + '</span><span><span class="chip plain ' + t[1] + '">' + t[0] + '</span></span>' +
        '<span>' + U.esc(r.msg) + (r.actor ? '<span class="who">' + U.esc(r.actor) + '</span>' : '') + '</span></li>';
    }).join('') : '<li class="empty">السجل فاضي</li>';
  }
  $$('#logKind button').forEach(function (b) {
    b.addEventListener('click', function () {
      S.logKind = b.dataset.v;
      $$('#logKind button').forEach(function (x) { x.classList.toggle('on', x === b); });
      renderLog();
    });
  });

  /* ============================ الإعدادات ============================ */

  function fillSettings() {
    Api.settings().then(function (st) {
      if (!st || !st.ok) return;
      S.settings = st;
      $('#sCompany').value = st.company_name || '';
      $('#sSite').value = st.site_url || '';
      $('#sDeadline').value = st.daily_deadline || '';
    });
  }

  function saveMany(pairs, btn) {
    var changed = pairs.filter(function (p) { return String(S.settings[p[0]] || '') !== p[1]; });
    if (!changed.length) return Promise.resolve('same');
    UI.busy(btn, true);
    var chain = Promise.resolve(true);
    changed.forEach(function (p) {
      chain = chain.then(function (ok) {
        if (!ok) return false;
        return Api.saveSetting(p[0], p[1]).then(function (res) {
          if (!res || !res.ok) { UI.toast((res && res.message) || 'تعذر الحفظ', 'bad'); return false; }
          return true;
        });
      });
    });
    return chain.then(function (ok) { UI.busy(btn, false); return ok; });
  }
  function done(ok, btn) {
    if (ok === 'same') { UI.toast('ما فيه تغيير'); return; }
    if (ok) { UI.toast('تم الحفظ', 'ok'); fillSettings(); }
  }

  $('#setForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('#sCompany').value.trim();
    saveMany([['company_name', name], ['site_url', $('#sSite').value.trim()], ['daily_deadline', $('#sDeadline').value]], $('#setSave'))
      .then(function (ok) { done(ok); if (ok === true) setCompany(name); });
  });

  $('#addAdminForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('#newAdmin').value.trim();
    if (!v) return;
    Api.addAdmin(v).then(function (res) {
      UI.toast(res && res.ok ? 'صار ' + v + ' مسؤول' : (res && res.message) || 'تعذر', res && res.ok ? 'ok' : 'bad');
      if (res && res.ok) $('#newAdmin').value = '';
    });
  });
})();
