/* مرصد — طبقة مشتركة بين صفحة الموظفين ولوحة الإدارة
 * Api.*  نفس الدوال سواء كان الاتصال بـ Supabase أو بوضع التجربة (localStorage)
 * UI.*   أدوات صغيرة للواجهة
 */
(function (root) {
  'use strict';

  var CFG = root.MIRSAD || {};
  var URL_ = String(CFG.supabaseUrl || '').trim().replace(/\/+$/, '');
  var KEY_ = String(CFG.supabaseKey || '').trim();
  var forcedDemo = /[?&]demo=1\b/.test(location.search);
  var LIVE = !forcedDemo && /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(URL_) && KEY_.length > 20;
  var LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.js';
  var LIB_SRI = 'sha384-TcHRA3zBbn+Lexh5n+Oil4guNPOS3rjNDpGRAN46u/s/mB2IZ50ceC6TYDU2yvgK';
  var BUCKET = 'report-files';
  var TZ = 'Asia/Riyadh';

  /* ------------------------------ أدوات عامة ------------------------------ */

  var U = {};
  U.digits = function (v) {
    return String(v == null ? '' : v)
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      .replace(/\D/g, '');
  };
  U.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  // تاريخ اليوم بتوقيت الرياض: YYYY-MM-DD
  U.today = function () {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  };
  U.parse = function (iso) { var p = String(iso).slice(0, 10).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); };
  U.iso = function (d) { return d.toISOString().slice(0, 10); };
  U.addDays = function (iso, n) { var d = U.parse(iso); d.setUTCDate(d.getUTCDate() + n); return U.iso(d); };
  U.weekStart = function (iso) { var d = U.parse(iso); return U.addDays(iso, -d.getUTCDay()); };
  U.diffDays = function (a, b) { return Math.round((U.parse(a) - U.parse(b)) / 86400000); };
  var DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  U.dayName = function (iso) { return DAYS[U.parse(iso).getUTCDay()]; };
  U.monthName = function (m) { return MONTHS[m]; };
  U.shortDate = function (iso) { var d = U.parse(iso); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; };
  U.longDate = function (iso) { return U.dayName(iso) + ' ' + U.shortDate(iso); };
  U.period = function (r) {
    if (r.kind === 'weekly') return 'أسبوع ' + U.shortDate(r.periodStart) + ' – ' + U.shortDate(r.periodEnd || U.addDays(r.periodStart, 6));
    return U.longDate(r.periodStart);
  };
  U.stamp = function (ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
    var o = {}; f.forEach(function (p) { o[p.type] = p.value; });
    return o.day + '/' + o.month + ' ' + o.hour + ':' + o.minute;
  };
  U.relative = function (ts) {
    var s = Math.round((Date.now() - new Date(ts).getTime()) / 1000);
    if (s < 60) return 'قبل لحظات';
    if (s < 3600) { var m = Math.round(s / 60); return 'قبل ' + (m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتين' : m + (m <= 10 ? ' دقائق' : ' دقيقة')); }
    if (s < 86400) { var h = Math.round(s / 3600); return 'قبل ' + (h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h + (h <= 10 ? ' ساعات' : ' ساعة')); }
    return U.stamp(ts);
  };
  U.size = function (b) { return b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; };
  U.device = function () {
    var ua = navigator.userAgent, b = 'متصفح', o = '';
    if (/Edg\//.test(ua)) b = 'Edge'; else if (/OPR\//.test(ua)) b = 'Opera'; else if (/Chrome\//.test(ua)) b = 'Chrome';
    else if (/Firefox\//.test(ua)) b = 'Firefox'; else if (/Safari\//.test(ua)) b = 'Safari';
    if (/iPhone/.test(ua)) o = 'iPhone'; else if (/iPad/.test(ua)) o = 'iPad'; else if (/Android/.test(ua)) o = 'Android';
    else if (/Windows/.test(ua)) o = 'Windows'; else if (/Mac OS X/.test(ua)) o = 'Mac'; else if (/Linux/.test(ua)) o = 'Linux';
    return o ? b + ' · ' + o : b;
  };
  U.store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (_) {} }
  };
  U.session = {
    get: function (k) { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch (_) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
    del: function (k) { try { sessionStorage.removeItem(k); } catch (_) {} }
  };
  U.STATUS = { pending: 'بانتظار المراجعة', approved: 'معتمد', returned: 'مطلوب تعديل' };
  U.KIND = { daily: 'يومي', weekly: 'أسبوعي' };

  // نوع الملف من محتواه الفعلي، مو من اسمه
  var OOXML = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
  U.sniff = function (file) {
    return file.slice(0, 16).arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf);
      var a = function (f, t) { return String.fromCharCode.apply(null, b.subarray(f, t)); };
      if (a(0, 5) === '%PDF-') return 'application/pdf';
      if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
      if (b[0] === 0x89 && a(1, 4) === 'PNG') return 'image/png';
      if (a(0, 4) === 'RIFF' && a(8, 12) === 'WEBP') return 'image/webp';
      if (a(4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1|heif)$/.test(a(8, 12))) return 'image/heic';
      if (b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04) {
        var ext = (file.name.split('.').pop() || '').toLowerCase();
        return OOXML[ext] || '';
      }
      return '';
    });
  };

  /* ------------------------------ Supabase ------------------------------ */

  var clientP = null;
  function client() {
    if (clientP) return clientP;
    clientP = new Promise(function (resolve, reject) {
      var make = function () {
        resolve(root.supabase.createClient(URL_, KEY_, {
          auth: { storage: root.sessionStorage, storageKey: 'mirsad-admin', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
        }));
      };
      if (root.supabase && root.supabase.createClient) return make();
      var s = document.createElement('script');
      s.src = LIB; s.integrity = LIB_SRI; s.crossOrigin = 'anonymous';
      s.onload = make;
      s.onerror = function () { clientP = null; reject(new Error('تعذر الاتصال. تأكد من الإنترنت وحاول مرة ثانية')); };
      document.head.appendChild(s);
    });
    return clientP;
  }
  function friendly(err) {
    var m = String((err && (err.message || err.error_description)) || err || '');
    if (/Could not find the (function|table)|schema cache/i.test(m)) return 'قاعدة البيانات غير مجهزة. شغّل ملف supabase.sql في Supabase';
    if (/Failed to fetch|NetworkError|network|Load failed/i.test(m)) return 'تعذر الاتصال. تأكد من الإنترنت وحاول مرة ثانية';
    if (/Invalid login credentials/i.test(m)) return 'الإيميل أو كلمة المرور غير صحيحة';
    if (/duplicate key|23505/i.test(m)) return 'الرقم الوظيفي مستخدم لموظف ثاني';
    if (/not admin|42501|permission denied/i.test(m)) return 'ما عندك صلاحية لهذه العملية';
    if (/staff_emp_no_check/.test(m)) return 'الرقم الوظيفي من 2 إلى 8 أرقام';
    if (/staff_email_check/.test(m)) return 'الإيميل غير صحيح';
    if (/staff_full_name_check/.test(m)) return 'الاسم من 2 إلى 80 حرف';
    return m || 'صار خطأ غير متوقع';
  }
  function guard(fn) {
    return function () {
      var args = arguments;
      return Promise.resolve().then(function () { return fn.apply(null, args); })
        .catch(function (e) { console.error(e); return { ok: false, message: friendly(e) }; });
    };
  }
  function rpc(name, args) {
    return client().then(function (c) { return c.rpc(name, args || {}); }).then(function (r) {
      if (r.error) throw r.error;
      return r.data;
    });
  }
  function q(res) { if (res.error) throw res.error; return res.data; }

  function mapReport(r) {
    return {
      id: r.id, ref: r.ref, empNo: r.emp_no, name: r.full_name, dept: r.dept, kind: r.kind,
      periodStart: r.period_start, periodEnd: r.period_end, done: r.done, next: r.next_steps, blockers: r.blockers,
      hours: r.hours == null ? null : Number(r.hours), progress: r.progress, status: r.status, note: r.review_note,
      reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, revision: r.revision, submittedAt: r.submitted_at,
      files: (r.report_files || []).map(function (f) { return { id: f.id, path: f.path, name: f.file_name, type: f.file_type, size: Number(f.file_size) }; })
    };
  }
  function mapStaff(s) {
    return { empNo: s.emp_no, name: s.full_name, dept: s.dept, title: s.job_title, email: s.email, active: s.active,
             lockedUntil: s.locked_until, lastLogin: s.last_login_at, createdAt: s.created_at };
  }

  var Live = {
    mode: 'live',
    requestCode: function (emp) { return rpc('request_code', { p_emp: emp, p_device: U.device() }); },
    verifyCode: function (emp, code) { return rpc('verify_code', { p_emp: emp, p_code: code, p_device: U.device() }); },
    sessionInfo: function (tok) { return rpc('session_info', { p_token: tok }); },
    signOut: function (tok) { return rpc('sign_out', { p_token: tok }); },
    myReports: function (tok) { return rpc('my_reports', { p_token: tok }); },
    uploadFile: function (tok, file, type) {
      return rpc('prepare_upload', { p_token: tok, p_type: type, p_size: file.size, p_name: file.name }).then(function (res) {
        if (!res || !res.ok) return res;
        return client().then(function (c) {
          return c.storage.from(BUCKET).upload(res.path, file, { contentType: type, upsert: false });
        }).then(function (up) {
          if (up.error) throw up.error;
          return { ok: true, slot: res.slot };
        });
      });
    },
    saveReport: function (tok, payload) { return rpc('save_report', { p_token: tok, p: payload }); },

    adminSession: function () {
      return client().then(function (c) { return c.auth.getSession(); }).then(function (r) {
        return r.data && r.data.session ? { email: r.data.session.user.email } : null;
      });
    },
    adminSignIn: function (email, password) {
      return client().then(function (c) { return c.auth.signInWithPassword({ email: email, password: password }); }).then(function (r) {
        if (r.error) throw r.error;
        return { ok: true, email: r.data.user.email };
      });
    },
    adminSignOut: function () { return client().then(function (c) { return c.auth.signOut(); }).then(function () { return { ok: true }; }); },
    isAdmin: function () { return rpc('is_admin'); },
    setupNeeded: function () { return rpc('admin_setup_needed'); },
    claimAdmin: function (code) { return rpc('claim_admin', { p_code: code }); },
    reports: function (f) {
      return client().then(function (c) {
        var x = c.from('reports').select('*, report_files(id, path, file_name, file_type, file_size)')
          .gte('period_start', f.from).lte('period_start', f.to)
          .order('period_start', { ascending: false }).order('submitted_at', { ascending: false }).limit(2000);
        return x;
      }).then(q).then(function (rows) { return rows.map(mapReport); });
    },
    staff: function () {
      return client().then(function (c) { return c.from('staff').select('*').order('emp_no'); }).then(q).then(function (rows) { return rows.map(mapStaff); });
    },
    saveStaff: function (s, original) {
      var row = { emp_no: s.empNo, full_name: s.name, dept: s.dept, job_title: s.title, email: s.email, active: s.active };
      return client().then(function (c) {
        return original ? c.from('staff').update(row).eq('emp_no', original).select() : c.from('staff').insert(row).select();
      }).then(q).then(function (rows) { return { ok: true, staff: mapStaff(rows[0]) }; });
    },
    deleteStaff: function (empNo) {
      return client().then(function (c) { return c.from('staff').delete().eq('emp_no', empNo); }).then(q).then(function () { return { ok: true }; });
    },
    review: function (id, decision, note) { return rpc('admin_review', { p_id: id, p_decision: decision, p_note: note || '' }); },
    approveMany: function (ids) { return rpc('admin_approve_many', { p_ids: ids }); },
    deleteReport: function (id) {
      return rpc('admin_delete_report', { p_id: id }).then(function (res) {
        if (res && res.ok && res.paths && res.paths.length) {
          return client().then(function (c) { return c.storage.from(BUCKET).remove(res.paths); }).then(function () { return res; });
        }
        return res;
      });
    },
    fileUrl: function (path) {
      return client().then(function (c) { return c.storage.from(BUCKET).createSignedUrl(path, 300); }).then(function (r) {
        if (r.error) throw r.error;
        return r.data.signedUrl;
      });
    },
    sendWelcome: function (empNo) { return rpc('admin_send_welcome', { p_emp: empNo }); },
    remind: function (day) { return rpc('admin_remind', { p_day: day }); },
    unlock: function (empNo) { return rpc('admin_unlock', { p_emp: empNo }); },
    signOutStaff: function (empNo) { return rpc('admin_sign_out_staff', { p_emp: empNo }); },
    importStaff: function (rows) { return rpc('admin_import_staff', { p_rows: rows }); },
    settings: function () { return rpc('admin_settings'); },
    saveSetting: function (k, v) { return rpc('admin_save_setting', { p_key: k, p_value: v }); },
    testMail: function () { return rpc('admin_test_mail'); },
    addAdmin: function (email) { return rpc('admin_add', { p_email: email }); },
    log: function () {
      return client().then(function (c) { return c.from('audit_log').select('*').order('id', { ascending: false }).limit(300); }).then(q);
    }
  };

  /* ------------------------------ وضع التجربة ------------------------------ */
  // نفس السلوك تقريباً، والبيانات تنحفظ في المتصفح. رمز التحقق يظهر في إشعار بدل الإيميل.

  var DKEY = 'mirsad-demo-v1';
  function seed() {
    var t = U.today();
    var staff = [
      ['07', 'سارة العتيبي', 'المالية', 'محاسبة أولى', 'sara@example.com'],
      ['114', 'فهد الشمري', 'تقنية المعلومات', 'مهندس شبكات', 'fahad@example.com'],
      ['2031', 'نورة القحطاني', 'الموارد البشرية', 'أخصائية توظيف', 'noura@example.com'],
      ['45120', 'عبدالله الحربي', 'المبيعات', 'مدير حسابات', 'abdullah@example.com'],
      ['88', 'ريم الدوسري', 'المالية', 'محللة مالية', 'reem@example.com'],
      ['3307', 'ماجد الزهراني', 'تقنية المعلومات', 'مطور', ''],
      ['612', 'هيا السبيعي', 'المبيعات', 'تنفيذي مبيعات', 'haya@example.com']
    ].map(function (r) { return { empNo: r[0], name: r[1], dept: r[2], title: r[3], email: r[4], active: true, createdAt: new Date(Date.now() - 90 * 864e5).toISOString() }; });
    var tasks = {
      'المالية': ['مطابقة كشوف البنك لشهر نوفمبر', 'تجهيز مسودة تقرير المصروفات', 'مراجعة فواتير الموردين المتأخرة', 'تحديث جدول التدفقات النقدية'],
      'تقنية المعلومات': ['ترقية نظام النسخ الاحتياطي', 'حل 6 بلاغات دعم فني', 'إعداد شبكة الفرع الجديد', 'مراجعة صلاحيات المستخدمين'],
      'الموارد البشرية': ['مقابلات لوظيفة محاسب (3 مرشحين)', 'تحديث ملفات الموظفين الجدد', 'إعداد خطة تدريب الربع القادم'],
      'المبيعات': ['زيارة عميلين في حي العليا', 'متابعة 12 عرض سعر', 'إغلاق صفقة توريد مع مؤسسة النخبة', 'تحديث بيانات العملاء في النظام']
    };
    var reports = [], seq = 0, statuses = ['approved', 'approved', 'approved', 'pending', 'returned'];
    var blockersList = ['بانتظار اعتماد الصلاحيات من الإدارة', 'الطابعة في الدور الثاني معطلة من يومين',
                        'العميل ما رد على العرض للحين', 'نحتاج نسخة محدثة من عقد المورد'];
    var rnd = function (a, b) { var x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };
    for (var d = 24; d >= 0; d--) {
      var day = U.addDays(t, -d), dow = U.parse(day).getUTCDay();
      if (dow === 5 || dow === 6) continue;
      staff.forEach(function (s, i) {
        if (rnd(i, d) < 0.12 + (i === 5 ? 0.35 : 0) && d > 0) return;
        if (d <= 1 && rnd(d, i) < 0.4) return;
        var list = tasks[s.dept], st = d < 2 ? 'pending' : statuses[(i + d) % 5];
        seq++;
        reports.push({
          id: 'r' + seq, ref: 'D' + day.slice(2, 4) + day.slice(5, 7) + '-' + String(seq).padStart(4, '0'),
          empNo: s.empNo, name: s.name, dept: s.dept, kind: 'daily', periodStart: day, periodEnd: day,
          done: '- ' + list[(i + d) % list.length] + '\n- ' + list[(i + d + 1) % list.length],
          next: list[(i + d + 2) % list.length], blockers: rnd(d + 3, i) < 0.12 ? blockersList[(i + d) % blockersList.length] : '',
          hours: 6 + ((i + d) % 4) * 0.5, progress: 55 + ((i * 11 + d * 7) % 45), status: st,
          note: st === 'returned' ? 'أضف تفاصيل أكثر عن المهمة الثانية' : '', reviewedBy: st === 'pending' ? '' : 'admin@demo',
          reviewedAt: st === 'pending' ? null : new Date().toISOString(), revision: 1,
          submittedAt: new Date(U.parse(day).getTime() + (13 + (i % 4)) * 3600000).toISOString(),
          files: (i + d) % 4 === 0 ? [{ id: seq, path: 'demo/' + seq + '.pdf', name: 'مرفق-' + seq + '.pdf', type: 'application/pdf', size: 184320 }] : []
        });
      });
    }
    return { staff: staff, reports: reports, codes: {}, sessions: {}, seq: seq, log: [],
             settings: { company_name: 'مرصد', site_url: location.href.replace(/admin\.html.*$/, ''), daily_deadline: '17:00', admin_email: 'admin@demo' },
             admin: null };
  }
  function db() { var d = U.store.get(DKEY, null); if (!d) { d = seed(); U.store.set(DKEY, d); } return d; }
  function save(d) { U.store.set(DKEY, d); }
  function wait(v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 250 + Math.random() * 250); }); }
  function fail(m, c) { return { ok: false, message: m, code: c || '' }; }
  function me(s) { return { empNo: s.empNo, name: s.name, dept: s.dept, title: s.title, email: s.email.replace(/^(.{2}).*(.)@/, '$1***$2@') }; }
  function sess(d, tok) { var e = d.sessions[tok]; return e ? d.staff.filter(function (s) { return s.empNo === e && s.active; })[0] : null; }
  function dlog(d, kind, msg) { d.log.unshift({ id: Date.now(), at: new Date().toISOString(), kind: kind, actor: 'admin@demo', msg: msg }); d.log = d.log.slice(0, 200); }

  var Demo = {
    mode: 'demo',
    requestCode: function (emp) {
      var d = db(); emp = U.digits(emp);
      if (!/^\d{2,8}$/.test(emp)) return wait(fail('الرقم الوظيفي من 2 إلى 8 أرقام'));
      var s = d.staff.filter(function (x) { return x.empNo === emp && x.active; })[0];
      if (s && !s.email) return wait(fail('ما فيه إيميل مسجل لهذا الرقم. تواصل مع الإدارة لإضافته', 'NOEMAIL'));
      if (s) {
        var code = String(100000 + Math.floor(Math.random() * 900000));
        d.codes[emp] = { code: code, exp: Date.now() + 600000 }; save(d);
        setTimeout(function () { UI.toast('وضع التجربة: رمز التحقق ' + code, 'info', 9000); }, 700);
      }
      return wait({ ok: true, cooldown: 60, ttl: 600 });
    },
    verifyCode: function (emp, code) {
      var d = db(), c = d.codes[emp];
      if (!c || c.exp < Date.now() || c.code !== U.digits(code)) return wait(fail('الرمز غير صحيح أو انتهت صلاحيته', 'BADCODE'));
      delete d.codes[emp];
      var tok = 'demo-' + Math.random().toString(36).slice(2);
      d.sessions[tok] = emp; save(d);
      var s = d.staff.filter(function (x) { return x.empNo === emp; })[0];
      s.lastLogin = new Date().toISOString(); save(d);
      return wait({ ok: true, token: tok, me: me(s) });
    },
    sessionInfo: function (tok) {
      var d = db(), s = sess(d, tok);
      return wait(s ? { ok: true, me: me(s), deadline: d.settings.daily_deadline, company: d.settings.company_name, today: U.today() }
                    : fail('انتهت الجلسة. سجّل دخولك من جديد', 'SESSION'));
    },
    signOut: function (tok) { var d = db(); delete d.sessions[tok]; save(d); return wait({ ok: true }); },
    myReports: function (tok) {
      var d = db(), s = sess(d, tok);
      if (!s) return wait(fail('انتهت الجلسة', 'SESSION'));
      return wait({ ok: true, today: U.today(), reports: d.reports.filter(function (r) { return r.empNo === s.empNo; })
        .sort(function (a, b) { return a.periodStart < b.periodStart ? 1 : -1; }) });
    },
    uploadFile: function (tok, file, type) {
      return wait({ ok: true, slot: JSON.stringify({ name: file.name, type: type, size: file.size }) });
    },
    saveReport: function (tok, p) {
      var d = db(), s = sess(d, tok), t = U.today();
      if (!s) return wait(fail('انتهت الجلسة', 'SESSION'));
      var start = p.kind === 'weekly' ? U.weekStart(p.periodStart) : p.periodStart;
      if (start > t) return wait(fail('ما تقدر ترسل تقرير لفترة ما بدأت'));
      if (String(p.done || '').trim().length < 5) return wait(fail('اكتب وش أنجزت (5 أحرف على الأقل)'));
      var r = d.reports.filter(function (x) { return x.empNo === s.empNo && x.kind === p.kind && x.periodStart === start; })[0];
      if (r && r.status === 'approved') return wait(fail('هذا التقرير معتمد وما يتعدّل', 'LOCKED'));
      var created = !r;
      if (!r) {
        d.seq++;
        r = { id: 'r' + d.seq, ref: (p.kind === 'weekly' ? 'W' : 'D') + t.slice(2, 4) + t.slice(5, 7) + '-' + String(d.seq).padStart(4, '0'),
              empNo: s.empNo, kind: p.kind, periodStart: start, periodEnd: p.kind === 'weekly' ? U.addDays(start, 6) : start, files: [], revision: 1 };
        d.reports.push(r);
      } else if (r.status === 'returned') r.revision++;
      r.name = s.name; r.dept = s.dept; r.done = p.done; r.next = p.next; r.blockers = p.blockers;
      r.hours = p.hours === '' || p.hours == null ? null : Number(p.hours);
      r.progress = p.progress === '' || p.progress == null ? null : Number(p.progress);
      r.status = 'pending'; r.submittedAt = new Date().toISOString();
      r.files = r.files.filter(function (f) { return (p.removeFiles || []).indexOf(String(f.id)) < 0; });
      (p.slots || []).forEach(function (sl) {
        var f = JSON.parse(sl); if (r.files.length < 5) r.files.push({ id: Date.now() + Math.random(), path: 'demo/x', name: f.name, type: f.type, size: f.size });
      });
      save(d);
      return wait({ ok: true, created: created, report: r });
    },

    adminSession: function () { var d = db(); return wait(d.admin ? { email: d.admin } : null); },
    adminSignIn: function (email, pass) {
      if (!email || !pass) return wait(fail('اكتب الإيميل وكلمة المرور'));
      var d = db(); d.admin = email; save(d); return wait({ ok: true, email: email });
    },
    adminSignOut: function () { var d = db(); d.admin = null; save(d); return wait({ ok: true }); },
    isAdmin: function () { return wait(true); },
    setupNeeded: function () { return wait(false); },
    claimAdmin: function () { return wait({ ok: true }); },
    reports: function (f) {
      return wait(db().reports.filter(function (r) { return r.periodStart >= f.from && r.periodStart <= f.to; })
        .sort(function (a, b) { return a.periodStart < b.periodStart ? 1 : a.periodStart > b.periodStart ? -1 : (a.submittedAt < b.submittedAt ? 1 : -1); }));
    },
    staff: function () { return wait(db().staff.slice().sort(function (a, b) { return a.empNo < b.empNo ? -1 : 1; })); },
    saveStaff: function (s, original) {
      var d = db();
      if (!/^\d{2,8}$/.test(s.empNo)) return wait(fail('الرقم الوظيفي من 2 إلى 8 أرقام'));
      if (d.staff.some(function (x) { return x.empNo === s.empNo && x.empNo !== original; })) return wait(fail('الرقم الوظيفي مستخدم لموظف ثاني'));
      var cur = original ? d.staff.filter(function (x) { return x.empNo === original; })[0] : null;
      if (cur) Object.assign(cur, s); else d.staff.push(Object.assign({ createdAt: new Date().toISOString() }, s));
      save(d); return wait({ ok: true, staff: s });
    },
    deleteStaff: function (empNo) { var d = db(); d.staff = d.staff.filter(function (x) { return x.empNo !== empNo; }); save(d); return wait({ ok: true }); },
    review: function (id, decision, note) {
      var d = db(), r = d.reports.filter(function (x) { return x.id === id; })[0];
      if (decision === 'returned' && String(note || '').trim().length < 3) return wait(fail('اكتب سبب الإرجاع للموظف'));
      r.status = decision; r.note = note || ''; r.reviewedAt = decision === 'pending' ? null : new Date().toISOString(); r.reviewedBy = 'admin@demo';
      dlog(d, 'admin', (decision === 'approved' ? 'اعتماد' : decision === 'returned' ? 'إرجاع' : 'إعادة للمراجعة') + ' التقرير ' + r.ref);
      save(d); return wait({ ok: true, emailed: decision === 'returned' });
    },
    approveMany: function (ids) {
      var d = db(), n = 0;
      d.reports.forEach(function (r) { if (ids.indexOf(r.id) >= 0 && r.status === 'pending') { r.status = 'approved'; r.reviewedAt = new Date().toISOString(); n++; } });
      dlog(d, 'admin', 'اعتماد ' + n + ' تقرير دفعة وحدة'); save(d); return wait({ ok: true, count: n });
    },
    deleteReport: function (id) { var d = db(); d.reports = d.reports.filter(function (r) { return r.id !== id; }); save(d); return wait({ ok: true }); },
    fileUrl: function () { return wait(null); },
    sendWelcome: function (empNo) { var d = db(); dlog(d, 'mail', 'رسالة ترحيب إلى ' + empNo); save(d); return wait({ ok: true, emailed: true }); },
    remind: function (day) {
      var d = db(), done = {};
      d.reports.forEach(function (r) { if (r.kind === 'daily' && r.periodStart === day) done[r.empNo] = 1; });
      var miss = d.staff.filter(function (s) { return s.active && !done[s.empNo]; });
      var sent = miss.filter(function (s) { return s.email; }).length;
      dlog(d, 'mail', 'تذكير بتقرير ' + day + ': ' + sent + ' إيميل'); save(d);
      return wait({ ok: true, sent: sent, skipped: miss.length - sent });
    },
    unlock: function () { return wait({ ok: true }); },
    signOutStaff: function () { return wait({ ok: true, count: 1 }); },
    importStaff: function (rows) {
      var d = db(), n = 0, errors = [];
      rows.forEach(function (r, i) {
        if (!/^\d{2,8}$/.test(r.empNo) || String(r.name || '').length < 2) { errors.push({ line: i + 1, empNo: r.empNo }); return; }
        var cur = d.staff.filter(function (x) { return x.empNo === r.empNo; })[0];
        if (cur) Object.assign(cur, r); else d.staff.push(Object.assign({ active: true, createdAt: new Date().toISOString() }, r));
        n++;
      });
      save(d); return wait({ ok: true, count: n, errors: errors });
    },
    settings: function () { var d = db(); return wait(Object.assign({ ok: true, mailer: false, today: U.today() }, d.settings)); },
    saveSetting: function (k, v) { var d = db(); d.settings[k] = v; save(d); return wait({ ok: true }); },
    testMail: function () { return wait(fail('وضع التجربة ما يرسل إيميلات')); },
    addAdmin: function () { return wait({ ok: true }); },
    log: function () { return wait(db().log); },
    reset: function () { U.store.del(DKEY); }
  };

  var Api = {};
  var impl = LIVE ? Live : Demo;
  Object.keys(impl).forEach(function (k) { Api[k] = typeof impl[k] === 'function' ? guard(impl[k]) : impl[k]; });

  /* ------------------------------ واجهة ------------------------------ */

  var UI = {};
  UI.$ = function (sel, el) { return (el || document).querySelector(sel); };
  UI.$$ = function (sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); };

  var toastBox;
  UI.toast = function (msg, tone, ms) {
    if (!toastBox) { toastBox = document.createElement('div'); toastBox.className = 'toasts'; toastBox.setAttribute('aria-live', 'polite'); document.body.appendChild(toastBox); }
    var t = document.createElement('div');
    t.className = 'toast ' + (tone || '');
    t.textContent = msg;
    toastBox.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('in'); });
    setTimeout(function () { t.classList.remove('in'); setTimeout(function () { t.remove(); }, 300); }, ms || 3800);
  };

  UI.busy = function (btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.classList.add('is-busy'); if (label) btn.textContent = label; }
    else { btn.disabled = false; btn.classList.remove('is-busy'); if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  };

  // خانات رمز التحقق: لصق، أسهم، حذف، وأرقام عربية
  UI.codeInput = function (wrap, len, onDone) {
    wrap.innerHTML = '';
    var boxes = [];
    for (var i = 0; i < len; i++) {
      var b = document.createElement('input');
      b.type = 'text'; b.inputMode = 'numeric'; b.className = 'digit';   // بدون maxLength: تعبئة iOS التلقائية تحط الرمز كامل في أول خانة
      b.setAttribute('aria-label', 'الرقم ' + (i + 1));
      b.autocomplete = i === 0 ? 'one-time-code' : 'off';
      wrap.appendChild(b); boxes.push(b);
    }
    var api = {
      value: function () { return boxes.map(function (b) { return b.value; }).join(''); },
      clear: function () { boxes.forEach(function (b) { b.value = ''; b.classList.remove('on'); }); boxes[0].focus(); },
      shake: function () { wrap.classList.remove('shake'); void wrap.offsetWidth; wrap.classList.add('shake'); },
      disable: function (on) { boxes.forEach(function (b) { b.disabled = on; }); },
      focus: function () { (boxes.filter(function (b) { return !b.value; })[0] || boxes[len - 1]).focus(); }
    };
    function fill(start, str) {
      var ds = U.digits(str).split('');
      for (var i = start; i < len && ds.length; i++) { boxes[i].value = ds.shift(); boxes[i].classList.add('on'); }
      api.focus();
      if (api.value().length === len) onDone(api.value());
    }
    boxes.forEach(function (b, i) {
      b.addEventListener('input', function () {
        var v = U.digits(b.value);
        if (v.length > 1) { b.value = ''; fill(i, v); return; }
        b.value = v; b.classList.toggle('on', !!v);
        if (v && i < len - 1) boxes[i + 1].focus();
        if (api.value().length === len) onDone(api.value());
      });
      b.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !b.value && i > 0) { boxes[i - 1].value = ''; boxes[i - 1].classList.remove('on'); boxes[i - 1].focus(); e.preventDefault(); }
        if (e.key === 'ArrowRight' && i > 0) boxes[i - 1].focus();
        if (e.key === 'ArrowLeft' && i < len - 1) boxes[i + 1].focus();
      });
      b.addEventListener('paste', function (e) { e.preventDefault(); fill(i, (e.clipboardData || root.clipboardData).getData('text')); });
      b.addEventListener('focus', function () { b.select(); });
    });
    return api;
  };

  UI.modal = function (html, opts) {
    opts = opts || {};
    var back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = '<div class="modal ' + (opts.wide ? 'wide' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(back);
    document.body.classList.add('locked');
    requestAnimationFrame(function () { back.classList.add('in'); });
    var close = function () {
      back.classList.remove('in');
      document.removeEventListener('keydown', onKey);
      setTimeout(function () { back.remove(); if (!UI.$('.modal-back')) document.body.classList.remove('locked'); }, 200);
    };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    UI.$$('[data-close]', back).forEach(function (b) { b.addEventListener('click', close); });
    var first = UI.$('input,textarea,select', back);
    if (first && !opts.noFocus) setTimeout(function () { first.focus(); }, 60);
    return { el: back.firstChild, close: close };
  };

  UI.confirm = function (title, text, okText, danger) {
    return new Promise(function (resolve) {
      var m = UI.modal('<h3>' + U.esc(title) + '</h3><p class="muted">' + U.esc(text) + '</p>' +
        '<div class="row end gap"><button class="btn ghost" data-close>إلغاء</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" data-ok>' + U.esc(okText || 'تأكيد') + '</button></div>', { noFocus: true });
      UI.$('[data-ok]', m.el).addEventListener('click', function () { m.close(); resolve(true); });
      UI.$$('[data-close]', m.el).forEach(function (b) { b.addEventListener('click', function () { resolve(false); }); });
    });
  };

  // الشعار: عدسة مرصد مع قوس مسح ونقطة
  UI.mark = function (size, light) {
    var ink = light ? '#ffffff' : '#1d1f4b';
    return '<svg class="mark" width="' + size + '" height="' + size + '" viewBox="0 0 48 48" aria-hidden="true">' +
      '<rect width="48" height="48" rx="12" fill="' + (light ? 'rgba(255,255,255,.08)' : '#1d1f4b') + '"/>' +
      '<path d="M12 33a14 14 0 0 1 24 0" fill="none" stroke="' + (light ? ink : '#ffffff') + '" stroke-width="3.2" stroke-linecap="round"/>' +
      '<path d="M17.5 33a8 8 0 0 1 13 0" fill="none" stroke="' + (light ? ink : '#ffffff') + '" stroke-opacity=".55" stroke-width="3.2" stroke-linecap="round"/>' +
      '<path d="M24 33 33.5 17.5" stroke="#e8933a" stroke-width="3.2" stroke-linecap="round"/>' +
      '<circle cx="34.5" cy="15.8" r="3.4" fill="#e8933a"/></svg>';
  };

  root.Mirsad = { Api: Api, UI: UI, U: U, live: LIVE, demo: !LIVE };
})(window);
