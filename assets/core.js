/* مرصد — طبقة مشتركة بين صفحة الموظفين ولوحة الإدارة
 * Api.*  الاتصال بقاعدة البيانات (Supabase)
 * UI.*   أدوات صغيرة للواجهة
 */
(function (root) {
  'use strict';

  var CFG = root.MIRSAD || {};
  var URL_ = String(CFG.supabaseUrl || '').trim().replace(/\/+$/, '');
  var KEY_ = String(CFG.supabaseKey || '').trim();
  var CONFIGURED = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(URL_) && KEY_.length > 20;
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
  // الجوال: 05xxxxxxxx ← 9665xxxxxxxx (نفس منطق قاعدة البيانات)
  U.phone = function (v) {
    var d = U.digits(v);
    if (/^05\d{8}$/.test(d)) return '966' + d.slice(1);
    if (/^5\d{8}$/.test(d)) return '966' + d;
    if (/^00/.test(d)) return d.slice(2);
    return d;
  };
  U.phoneOk = function (p) { return /^[1-9]\d{7,14}$/.test(p) && (!/^966/.test(p) || /^9665\d{8}$/.test(p)); };
  // للعرض: 966501234567 ← 050 123 4567
  U.phoneLocal = function (p) {
    p = String(p || '');
    if (/^9665\d{8}$/.test(p)) { var l = '0' + p.slice(3); return l.slice(0, 3) + ' ' + l.slice(3, 6) + ' ' + l.slice(6); }
    return p ? '+' + p : '';
  };
  U.waLink = function (phone, text) { return 'https://wa.me/' + String(phone || '') + (text ? '?text=' + encodeURIComponent(text) : ''); };
  // كلمة مرور عشوائية سهلة القراءة: Kq7m-x3Tp-9Rv
  U.genPassword = function () {
    var a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', v;
    do {
      var b = new Uint32Array(11); crypto.getRandomValues(b); v = '';
      for (var i = 0; i < 11; i++) { v += a[b[i] % a.length]; if (i === 3 || i === 7) v += '-'; }
    } while (!(/\d/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v)));
    return v;
  };
  U.copy = function (text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; });
    var t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
    t.remove(); return Promise.resolve(ok);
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
    if (/not admin|42501|permission denied/i.test(m)) return 'ما عندك صلاحية لهذه العملية';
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

  var Live = {
    mode: 'live',
    publicInfo: function () { return rpc('public_info'); },
    loginStart: function (user, pass) { return rpc('login_start', { p_user: user, p_pass: pass, p_device: U.device() }); },
    loginVerify: function (challenge, code) { return rpc('login_verify', { p_challenge: challenge, p_code: code, p_device: U.device() }); },
    sessionInfo: function (tok) { return rpc('session_info', { p_token: tok }); },
    signOut: function (tok) { return rpc('sign_out', { p_token: tok }); },
    myReports: function (tok) { return rpc('my_reports', { p_token: tok }); },
    mySessions: function (tok) { return rpc('my_sessions', { p_token: tok }); },
    signOutOthers: function (tok) { return rpc('sign_out_others', { p_token: tok }); },
    changePassword: function (tok, o, n) { return rpc('change_my_password', { p_token: tok, p_old: o, p_new: n }); },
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
      return rpc('admin_staff').then(function (res) {
        if (!res || !res.ok) throw new Error((res && res.message) || 'تعذر تحميل الموظفين');
        return res.staff || [];
      });
    },
    saveStaff: function (s, original) { return rpc('admin_save_staff', { p: s, p_orig: original || null }); },
    deleteStaff: function (empNo) { return rpc('admin_delete_staff', { p_emp: empNo }); },
    resetPassword: function (empNo) { return rpc('admin_reset_password', { p_emp: empNo }); },
    resetTotp: function (empNo) { return rpc('admin_reset_totp', { p_emp: empNo }); },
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
    unlock: function (empNo) { return rpc('admin_unlock', { p_emp: empNo }); },
    signOutStaff: function (empNo) { return rpc('admin_sign_out_staff', { p_emp: empNo }); },
    importStaff: function (rows) { return rpc('admin_import_staff', { p_rows: rows }); },
    settings: function () { return rpc('admin_settings'); },
    saveSetting: function (k, v) { return rpc('admin_save_setting', { p_key: k, p_value: v }); },
    addAdmin: function (email) { return rpc('admin_add', { p_email: email }); },
    log: function () {
      return client().then(function (c) { return c.from('audit_log').select('*').order('id', { ascending: false }).limit(300); }).then(q);
    }
  };

  var Api = {};
  Object.keys(Live).forEach(function (k) {
    Api[k] = typeof Live[k] !== 'function' ? Live[k] : CONFIGURED ? guard(Live[k])
      : function () { return Promise.resolve({ ok: false, message: 'الموقع غير مربوط بقاعدة البيانات. عبّئ config.js' }); };
  });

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

  root.Mirsad = { Api: Api, UI: UI, U: U, configured: CONFIGURED };
})(window);
