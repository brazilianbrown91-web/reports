/* مرصد — لوحة الإدارة */
(function () {
  'use strict';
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
      $('#viewLogin').classList.remove('hidden');
      $('#loginMsg').textContent = m;
    };
    Api.isAdmin().then(function (yes) {
      if (yes === true) return openApp(email);
      // خطأ اتصال أو قاعدة بيانات: لا نطلّعه من حسابه، نعرض السبب بس
      if (yes && yes.ok === false) return showLogin(yes.message);
      return Api.setupNeeded().then(function (need) {
        if (need && need.ok === false) return showLogin(need.message);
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

  Api.adminSession().then(function (s) { if (s) afterAuth(s.email); else $('#lEmail').focus(); });

  function openApp(email) {
    $('#viewLogin').classList.add('hidden');
    $('#viewApp').classList.remove('hidden');
    $('#adminEmail').textContent = email || '';
    Api.settings().then(function (st) {
      if (st && st.ok) {
        S.settings = st;
        if (st.today) S.today = String(st.today).slice(0, 10);
        if (st.company_name) { $('#companyName').textContent = st.company_name; }
      }
      S.ovDate = S.today;
      S.filter.from = U.addDays(S.today, -30);
      S.filter.to = S.today;
      $('#ovDate').value = S.ovDate; $('#ovDate').max = S.today;
      $('#fFrom').value = S.filter.from; $('#fTo').value = S.filter.to;
      return refresh();
    }).then(route);
  }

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
      renderOverview(); renderReports(); renderStaff();
    });
  }

  /* ============================ التنقل ============================ */

  function route() {
    var tab = (location.hash || '#overview').slice(1);
    if (!$('[data-pane="' + tab + '"]')) tab = 'overview';
    $$('.tab').forEach(function (p) { p.classList.toggle('hidden', p.dataset.pane !== tab); });
    $$('#nav a').forEach(function (a) { a.classList.toggle('on', a.dataset.tab === tab); });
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
    $('#kpis').innerHTML =
      '<div class="kpi"><span>أرسلوا التقرير</span><b>' + nSent + ' <small>/ ' + act.length + '</small></b><div class="meter"><i style="width:' + pct + '%"></i></div></div>' +
      '<div class="kpi link' + (pending.length ? '' : '') + '" data-go="pending"><span>بانتظار مراجعتك</span><b>' + pending.length + '</b></div>' +
      '<div class="kpi link' + (returned.length ? ' warn' : '') + '" data-go="returned"><span>رجعت للموظفين</span><b>' + returned.length + '</b></div>' +
      '<div class="kpi"><span>متوسط الإنجاز المعلن</span><b>' + (avg == null ? '—' : avg + '%') + '</b></div>';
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
    $('#remindBtn').disabled = !missing.length || !isWorkday(day) || U.diffDays(S.today, day) > 7;
    $('#missingList').innerHTML = missing.length ? missing.map(function (s) {
      return '<li><span class="avatar">' + U.esc(initials(s.name)) + '</span><div class="t"><b>' + U.esc(s.name) + '</b><small><span class="num">' + U.esc(s.empNo) + '</span> · ' + U.esc(s.dept || '—') + '</small></div>' +
        (s.email ? '' : '<span class="chip missing plain">بدون إيميل</span>') + '</li>';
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

  $('#remindBtn').addEventListener('click', function () {
    var btn = this, day = S.ovDate;
    UI.confirm('تذكير بالإيميل', 'بنرسل تذكير لكل موظف نشط ما أرسل تقرير ' + U.longDate(day) + '. الموظف ما يوصله أكثر من تذكير واحد لنفس اليوم.', 'إرسال').then(function (ok) {
      if (!ok) return;
      UI.busy(btn, true);
      Api.remind(day).then(function (res) {
        UI.busy(btn, false);
        if (!res || !res.ok) { UI.toast((res && res.message) || 'تعذر الإرسال', 'bad'); return; }
        UI.toast('أرسلنا ' + res.sent + ' تذكير' + (res.skipped ? ' · تخطينا ' + res.skipped + ' (بدون إيميل أو وصلهم تذكير)' : ''), 'ok', 5000);
      });
    });
  });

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
          UI.toast(dec === 'approved' ? 'تم الاعتماد' : dec === 'returned' ? (res.emailed ? 'رجع للموظف ووصله إيميل' : 'رجع للموظف') : 'رجع لقائمة المراجعة', 'ok');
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

  function renderStaff() {
    var q = norm($('#pQ').value.trim());
    var list = S.staff.filter(function (s) { return !q || norm([s.empNo, s.name, s.dept, s.title, s.email].join(' ')).indexOf(q) >= 0; });
    var act = S.staff.filter(function (s) { return s.active; }).length;
    $('#peopleCount').textContent = S.staff.length + ' موظف · ' + act + ' نشط';
    $('#staffEmpty').classList.toggle('hidden', S.staff.length > 0);
    var from = U.addDays(S.today, -29), counts = {};
    S.reports.forEach(function (r) { if (r.kind === 'daily' && r.periodStart >= from) counts[r.empNo] = (counts[r.empNo] || 0) + 1; });
    $('#staffTable tbody').innerHTML = list.map(function (s) {
      var start = s.createdAt && String(s.createdAt).slice(0, 10) > from ? String(s.createdAt).slice(0, 10) : from;
      var wd = workdaysBetween(start, S.today), n = counts[s.empNo] || 0;
      var p = wd ? Math.min(100, Math.round(n / wd * 100)) : 0;
      var locked = s.lockedUntil && new Date(s.lockedUntil) > new Date();
      return '<tr class="click' + (s.active ? '' : ' off') + '" data-emp="' + U.esc(s.empNo) + '">' +
        '<td class="who"><b>' + U.esc(s.name) + (s.active ? '' : ' <span class="chip plain">موقوف</span>') + (locked ? ' <span class="chip missing plain">مقفل مؤقتاً</span>' : '') + '</b>' +
          '<small><span class="num">' + U.esc(s.empNo) + '</span>' + (s.title ? ' · ' + U.esc(s.title) : '') + '</small></td>' +
        '<td class="hide-sm">' + U.esc(s.dept || '—') + '</td>' +
        '<td class="hide-md">' + (s.email ? '<span class="num" style="font-size:13px">' + U.esc(s.email) + '</span>' : '<span class="chip missing plain">بدون إيميل</span>') + '</td>' +
        '<td class="hide-sm faint" style="font-size:12.5px">' + (s.lastLogin ? U.esc(U.relative(s.lastLogin)) : 'ما دخل') + '</td>' +
        '<td>' + (s.active && wd ? '<div class="rate"><div class="track"><i class="' + (p >= 80 ? '' : p >= 50 ? 'mid' : 'low') + '" style="width:' + p + '%"></i></div><span class="num">' + p + '%</span></div>' : '—') + '</td>' +
        '<td class="acts"><div class="menu"><button class="btn plain sm" data-menu aria-label="خيارات">⋯</button><div class="menu-list">' +
          '<button data-a="edit">تعديل البيانات</button>' +
          '<button data-a="reports">عرض تقاريره</button>' +
          (s.email ? '<button data-a="welcome">إرسال رسالة ترحيب</button>' : '') +
          (locked ? '<button data-a="unlock">فك القفل المؤقت</button>' : '') +
          '<button data-a="signout">إنهاء جلساته المفتوحة</button>' +
          '<button data-a="delete" class="danger">حذف الموظف</button>' +
        '</div></div></td></tr>';
    }).join('');
    $$('#staffTable tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('.menu')) return;
        staffForm(S.staff.filter(function (s) { return s.empNo === tr.dataset.emp; })[0]);
      });
    });
    $$('#staffTable [data-menu]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var m = b.parentNode, open = m.classList.contains('open');
        $$('.menu.open').forEach(function (x) { x.classList.remove('open'); });
        if (!open) { m.classList.add('open'); placeMenu(b, m.querySelector('.menu-list')); }
      });
    });
    $$('#staffTable [data-a]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        b.closest('.menu').classList.remove('open');
        staffAction(b.dataset.a, S.staff.filter(function (s) { return s.empNo === b.closest('tr').dataset.emp; })[0]);
      });
    });
  }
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
    if (a === 'edit') return staffForm(s);
    if (a === 'reports') { $('#fQ').value = s.empNo; S.filter.q = s.empNo; setStatusFilter(''); location.hash = '#reports'; return; }
    if (a === 'welcome') return Api.sendWelcome(s.empNo).then(function (r) { UI.toast(r && r.ok ? 'أرسلنا رسالة الترحيب إلى ' + s.email : (r && r.message) || 'تعذر الإرسال', r && r.ok ? 'ok' : 'bad'); });
    if (a === 'unlock') return Api.unlock(s.empNo).then(function (r) { UI.toast(r && r.ok ? 'انفك القفل' : (r && r.message) || 'تعذر', r && r.ok ? 'ok' : 'bad'); refresh(); });
    if (a === 'signout') return Api.signOutStaff(s.empNo).then(function (r) { UI.toast(r && r.ok ? 'انتهت ' + (r.count || 0) + ' جلسة' : (r && r.message) || 'تعذر', r && r.ok ? 'ok' : 'bad'); });
    if (a === 'delete') {
      return UI.confirm('حذف ' + s.name, 'بينحذف الموظف وما يقدر يدخل. تقاريره السابقة تبقى محفوظة. لو تبي توقفه مؤقتاً استخدم "إيقاف" من التعديل.', 'حذف', true).then(function (ok) {
        if (!ok) return;
        Api.deleteStaff(s.empNo).then(function (r) { if (!r || !r.ok) return UI.toast((r && r.message) || 'تعذر الحذف', 'bad'); UI.toast('انحذف الموظف'); refresh(); });
      });
    }
  }

  function staffForm(s) {
    var depts = {}; S.staff.forEach(function (x) { if (x.dept) depts[x.dept] = 1; });
    var m = UI.modal(
      '<h3>' + (s ? 'تعديل بيانات الموظف' : 'إضافة موظف') + '</h3>' +
      '<form class="stack" id="sf" novalidate><div class="form-grid">' +
        '<label class="field"><span>الرقم الوظيفي <small>2 إلى 8 أرقام</small></span><input class="input ltr num" id="sfNo" inputmode="numeric" maxlength="8" value="' + U.esc(s ? s.empNo : '') + '"></label>' +
        '<label class="field"><span>الاسم</span><input class="input" id="sfName" maxlength="80" value="' + U.esc(s ? s.name : '') + '"></label>' +
        '<label class="field"><span>القسم</span><input class="input" id="sfDept" maxlength="60" list="deptList" value="' + U.esc(s ? s.dept : '') + '"></label>' +
        '<label class="field"><span>المسمى الوظيفي</span><input class="input" id="sfTitle" maxlength="60" value="' + U.esc(s ? s.title : '') + '"></label>' +
      '</div>' +
      '<datalist id="deptList">' + Object.keys(depts).map(function (d) { return '<option value="' + U.esc(d) + '">'; }).join('') + '</datalist>' +
      '<label class="field"><span>الإيميل <small>يوصله عليه رمز الدخول</small></span><input class="input ltr" id="sfEmail" type="email" dir="ltr" maxlength="120" value="' + U.esc(s ? s.email : '') + '"></label>' +
      '<label class="switch"><input type="checkbox" id="sfActive"' + (!s || s.active ? ' checked' : '') + '> الحساب نشط ويقدر يدخل</label>' +
      (s ? '' : '<label class="switch"><input type="checkbox" id="sfWelcome" checked> أرسل له رسالة ترحيب برقمه ورابط الموقع</label>') +
      '<p class="form-msg" id="sfMsg"></p>' +
      '<div class="row ' + (s ? 'between' : 'end') + ' gap sf-foot">' +
        (s ? '<button type="button" class="btn plain del-staff" id="sfDel">حذف الموظف</button>' : '') +
        '<div class="row gap"><button type="button" class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="sfSave" type="submit">حفظ</button></div></div></form>');

    if (s) $('#sfDel', m.el).addEventListener('click', function () { m.close(); staffAction('delete', s); });

    $('#sfNo', m.el).addEventListener('input', function () { var v = U.digits(this.value).slice(0, 8); if (v !== this.value) this.value = v; });
    $('#sf', m.el).addEventListener('submit', function (e) {
      e.preventDefault();
      var row = {
        empNo: U.digits($('#sfNo', m.el).value), name: $('#sfName', m.el).value.trim().replace(/\s+/g, ' '),
        dept: $('#sfDept', m.el).value.trim(), title: $('#sfTitle', m.el).value.trim(),
        email: $('#sfEmail', m.el).value.trim().toLowerCase(), active: $('#sfActive', m.el).checked
      };
      var msg = $('#sfMsg', m.el);
      if (!/^\d{2,8}$/.test(row.empNo)) { msg.textContent = 'الرقم الوظيفي من 2 إلى 8 أرقام'; return; }
      if (row.name.length < 2) { msg.textContent = 'اكتب اسم الموظف'; return; }
      if (row.email && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(row.email)) { msg.textContent = 'الإيميل غير صحيح'; return; }
      if (!row.email) { msg.textContent = 'بدون إيميل الموظف ما يقدر يستلم رمز الدخول. تقدر تحفظ وتضيفه بعدين.'; if (!this.dataset.warned) { this.dataset.warned = 1; return; } }
      var btn = $('#sfSave', m.el), welcome = $('#sfWelcome', m.el);
      UI.busy(btn, true);
      Api.saveStaff(row, s ? s.empNo : null).then(function (res) {
        UI.busy(btn, false);
        if (!res || !res.ok) { msg.textContent = (res && res.message) || 'تعذر الحفظ'; return; }
        m.close();
        UI.toast(s ? 'تم حفظ التعديل' : 'انضاف ' + row.name, 'ok');
        if (welcome && welcome.checked && row.email) {
          Api.sendWelcome(row.empNo).then(function (r) { if (!r || !r.ok) UI.toast('رسالة الترحيب: ' + ((r && r.message) || 'تعذر الإرسال'), 'bad', 5000); });
        }
        refresh();
      });
    });
  }

  // الاستيراد: نسخ ولصق من Excel (أعمدة: الرقم، الاسم، القسم، المسمى، الإيميل)
  $('#importBtn').addEventListener('click', function () {
    var m = UI.modal(
      '<h3>استيراد موظفين</h3><p class="muted">انسخ الأعمدة من Excel أو Google Sheets والصقها هنا بهذا الترتيب:<br>' +
      '<b>الرقم الوظيفي · الاسم · القسم · المسمى · الإيميل</b>. الموظف الموجود تتحدث بياناته.</p>' +
      '<textarea class="textarea paste" id="impText" placeholder="10452&#9;سارة العتيبي&#9;المالية&#9;محاسبة&#9;sara@company.com"></textarea>' +
      '<div id="impPrev"></div><p class="form-msg" id="impMsg"></p>' +
      '<div class="row end gap"><button class="btn ghost" data-close>إلغاء</button><button class="btn primary" id="impGo" disabled>استيراد</button></div>', { wide: true });
    var rows = [];
    $('#impText', m.el).addEventListener('input', function () {
      rows = this.value.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
        var c = l.split(l.indexOf('\t') >= 0 ? '\t' : /[,،;]/).map(function (x) { return x.trim().replace(/^"|"$/g, ''); });
        var r = { empNo: U.digits(c[0]), name: c[1] || '', dept: c[2] || '', title: c[3] || '', email: (c[4] || '').toLowerCase(), active: true };
        r.bad = !/^\d{2,8}$/.test(r.empNo) ? 'الرقم' : r.name.length < 2 ? 'الاسم' : r.email && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(r.email) ? 'الإيميل' : '';
        return r;
      }).filter(function (r) { return !/^(الرقم|رقم|emp|id)/i.test(r.name) || r.empNo; });
      var good = rows.filter(function (r) { return !r.bad; });
      $('#impPrev', m.el).innerHTML = rows.length ? '<div class="preview-table"><table class="table"><thead><tr><th>الرقم</th><th>الاسم</th><th>القسم</th><th>المسمى</th><th>الإيميل</th><th></th></tr></thead><tbody>' +
        rows.slice(0, 200).map(function (r) {
          return '<tr class="' + (r.bad ? 'bad-row' : '') + '"><td class="num">' + U.esc(r.empNo) + '</td><td>' + U.esc(r.name) + '</td><td>' + U.esc(r.dept) + '</td><td>' + U.esc(r.title) + '</td><td class="num">' + U.esc(r.email) + '</td><td>' + (r.bad ? U.esc(r.bad) + ' غير صحيح' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div><p class="hint">' + good.length + ' صالح' + (rows.length - good.length ? ' · ' + (rows.length - good.length) + ' فيه خطأ وبيتجاهل' : '') + '</p>' : '';
      $('#impGo', m.el).disabled = !good.length;
    });
    $('#impGo', m.el).addEventListener('click', function () {
      var btn = this, good = rows.filter(function (r) { return !r.bad; }).map(function (r) { return { empNo: r.empNo, name: r.name, dept: r.dept, title: r.title, email: r.email, active: true }; });
      UI.busy(btn, true);
      Api.importStaff(good).then(function (res) {
        UI.busy(btn, false);
        if (!res || !res.ok) { $('#impMsg', m.el).textContent = (res && res.message) || 'تعذر الاستيراد'; return; }
        m.close();
        UI.toast('تم استيراد ' + res.count + ' موظف' + (res.errors && res.errors.length ? ' · ' + res.errors.length + ' ما انضافوا' : ''), 'ok', 5000);
        refresh();
      });
    });
  });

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
    var tag = { security: ['أمني', 'missing'], admin: ['إداري', 'pending'], mail: ['إيميل', 'approved'] };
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
      $('#sLogo').value = st.logo_url || '';
      $('#sDeadline').value = st.daily_deadline || '';
      $('#sAdminMail').value = st.admin_email || '';
      $('#sMailer').value = st.mailer_url || '';
      $('#mailerState').innerHTML = st.mailer ? '<span class="chip approved">مفعّلة</span>' : '<span class="chip missing">غير مفعّلة</span>';
    });
  }

  function saveMany(pairs, btn) {
    var changed = pairs.filter(function (p) { return String(S.settings[p[0]] || '') !== p[1]; });
    if (!changed.length) { UI.toast('ما فيه تغيير'); return Promise.resolve(); }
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
    return chain.then(function (ok) {
      UI.busy(btn, false);
      if (ok) { UI.toast('تم الحفظ', 'ok'); fillSettings(); if (pairs[0][0] === 'company_name') $('#companyName').textContent = pairs[0][1]; }
    });
  }
  $('#setForm').addEventListener('submit', function (e) {
    e.preventDefault();
    saveMany([['company_name', $('#sCompany').value.trim()], ['site_url', $('#sSite').value.trim()],
              ['logo_url', $('#sLogo').value.trim()], ['daily_deadline', $('#sDeadline').value]], $('#setSave'));
  });
  $('#mailSave').addEventListener('click', function () {
    saveMany([['mailer_url', $('#sMailer').value.trim()], ['admin_email', $('#sAdminMail').value.trim().toLowerCase()]], this);
  });
  $('#testMailBtn').addEventListener('click', function () {
    var b = this; UI.busy(b, true);
    Api.testMail().then(function (res) {
      UI.busy(b, false);
      UI.toast(res && res.ok ? 'أرسلنا رسالة تجريبية إلى ' + res.to + '. لو ما وصلت خلال دقيقة، راجع رابط Mailer والسر' : (res && res.message) || 'تعذر الإرسال', res && res.ok ? 'ok' : 'bad', 6000);
    });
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
