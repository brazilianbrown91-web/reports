/**
 * Mailer.gs — مرسل إيميلات «مرصد»
 * ----------------------------------------------------------------
 * يشتغل على Google Apps Script تحت حساب Gmail اللي تنشره منه
 * (brazilianbrown91@gmail.com)، فكل الإيميلات تطلع من هذا الحساب.
 *
 * Supabase يرسل طلب لهذا السكربت (pg_net) والسكربت يرسل الإيميل:
 *   code      رمز التحقق عند تسجيل الدخول
 *   welcome   ترحيب بالموظف: رقمه الوظيفي ورابط الموقع
 *   returned  تقرير رجع للموظف مع ملاحظة المدير
 *   reminder  تذكير بالتقرير اليومي
 *   test      إيميل تجريبي من لوحة الإدارة
 *
 * التركيب:
 *   1) script.google.com ← New project ← الصق الملف كامل.
 *   2) حط قيمة mailer_secret (من نتيجة supabase.sql) مكان SECRET تحت.
 *   3) شغّل preview() مرة ← وافق على الصلاحيات ← يوصلك نموذج من كل إيميل.
 *   4) Deploy ← New deployment ← Web app
 *        Execute as: Me    Who has access: Anyone
 *      انسخ الرابط اللي ينتهي بـ /exec
 *   5) لوحة الإدارة ← الإعدادات ← رابط خدمة الإيميل ← الصق الرابط ← حفظ.
 *
 * بعد أي تعديل هنا: Deploy ← Manage deployments ← ✏️ ← Version: New version
 */

var CONFIG = {
  SECRET: 'ضع_mailer_secret_هنا',
  PREVIEW_TO: 'brazilianbrown91@gmail.com',
  ALLOWED_DOMAINS: [],          // مثال: ['company.com'] = يرسل لهذي النطاقات فقط. فاضي = أي إيميل
  REPLY_TO: '',                 // اختياري: إيميل الرد (مثلاً إيميل الموارد البشرية)
  DEFAULT_NAME: 'مرصد',
  MAX_AGE_SEC: 300,
  TZ: 'Asia/Riyadh'
};

var INK = '#1d1f4b', ACCENT = '#e8933a', MUTED = '#6b6f86', LINE = '#e6e7ef', PAPER = '#f4f4f8';
var FONT = "'Readex Pro','IBM Plex Sans Arabic',Tahoma,Arial,sans-serif";
var MONO = "'SFMono-Regular',Menlo,Consolas,'Courier New',monospace";

function doPost(e) {
  try {
    var d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!CONFIG.SECRET || CONFIG.SECRET.indexOf('ضع_') === 0) return reply_('not configured');
    if (!sameText_(String(d.secret || ''), CONFIG.SECRET)) return reply_('forbidden');
    if (Math.abs(Date.now() / 1000 - Number(d.ts || 0)) > CONFIG.MAX_AGE_SEC) return reply_('expired');

    var to = String(d.to || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(to)) return reply_('bad recipient');
    if (CONFIG.ALLOWED_DOMAINS.length && CONFIG.ALLOWED_DOMAINS.map(lower_).indexOf(to.split('@')[1]) < 0) return reply_('domain');

    // نفس الطلب ما ينرسل مرتين
    var cache = CacheService.getScriptCache();
    var key = 'm_' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(d.nonce) + '|' + d.ts + '|' + to)).slice(0, 40);
    if (cache.get(key)) return reply_('duplicate');
    cache.put(key, '1', 900);

    var ctx = {
      to: to,
      type: String(d.type || ''),
      name: clip_(d.name, 80) || 'زميلنا',
      empNo: clip_(d.empNo, 8).replace(/\D/g, ''),
      dept: clip_(d.dept, 60), title: clip_(d.title, 60),
      code: String(d.code || '').replace(/\D/g, '').slice(0, 6),
      ttl: Math.max(1, Math.min(60, Number(d.ttl) || 10)),
      device: clip_(d.device, 60), ip: clip_(d.ip, 45), time: clip_(d.time, 30),
      ref: clip_(d.ref, 20), kind: d.kind === 'weekly' ? 'weekly' : 'daily', period: clip_(d.period, 20),
      note: clip_(d.note, 1000, true), deadline: clip_(d.deadline, 5),
      company: clip_(d.company, 60) || CONFIG.DEFAULT_NAME,
      logo: https_(d.logo), site: https_(d.site)
    };
    var mail = build_(ctx);
    if (!mail) return reply_('bad type');
    send_(ctx, mail);
    return reply_('sent');
  } catch (err) {
    console.error(err);
    return reply_('error');
  }
}

function doGet() {
  return reply_('ok · remaining today: ' + MailApp.getRemainingDailyQuota());
}

/** يرسل لك نسخة من كل الإيميلات عشان تشوف شكلها */
function preview() {
  var base = {
    to: CONFIG.PREVIEW_TO, name: 'سارة العتيبي', empNo: '0712', dept: 'المالية', title: 'محاسبة أولى',
    code: '482917', ttl: 10, device: 'Safari · iPhone', ip: '203.0.113.24',
    time: Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy/MM/dd HH:mm'),
    ref: 'D2612-0042', kind: 'daily', period: Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy/MM/dd'),
    note: 'فضلاً أضف تفاصيل الساعات لكل مهمة، وأرفق ملف المطابقة.', deadline: '17:00',
    company: CONFIG.DEFAULT_NAME, logo: '', site: 'https://brazilianbrown91-web.github.io/reports/'
  };
  ['code', 'welcome', 'returned', 'reminder', 'test'].forEach(function (t) {
    var c = Object.assign({}, base, { type: t });
    send_(c, build_(c));
  });
  Logger.log('أُرسلت 5 نماذج إلى ' + CONFIG.PREVIEW_TO + '. المتبقي اليوم: ' + MailApp.getRemainingDailyQuota());
}

/* ------------------------------------------------------------------ */

function build_(c) {
  var site = c.site ? { href: c.site, text: 'فتح بوابة التقارير' } : null;
  var kindTxt = c.kind === 'weekly' ? 'الأسبوعي' : 'اليومي';
  switch (c.type) {
    case 'code':
      return {
        subject: c.code + ' رمز الدخول إلى ' + c.company,
        pre: 'رمز الدخول ' + c.code + '، صالح ' + c.ttl + ' دقائق.',
        tag: 'تسجيل دخول',
        body:
          p_('مرحباً ' + esc_(c.name) + '،') +
          p_('وصلنا طلب دخول إلى حسابك برقم وظيفي <b dir="ltr">' + esc_(c.empNo) + '</b>. أدخل الرمز التالي في صفحة الدخول:') +
          codeBlock_(c.code, 'صالح لمدة ' + c.ttl + ' دقائق، ولمرة واحدة فقط') +
          facts_([['الجهاز', c.device || 'متصفح ويب'], ['الوقت', c.time], ['عنوان IP', c.ip]]) +
          aside_('إذا ما طلبت الرمز، تجاهل الرسالة. حسابك ما يُفتح بدون هذا الرمز، ولا أحد من الإدارة بيطلبه منك.'),
        text: 'مرحباً ' + c.name + '،\n\n' +
              'رمز الدخول إلى ' + c.company + ': ' + c.code + '\n' +
              'الرقم الوظيفي: ' + c.empNo + '\n' +
              'الرمز صالح ' + c.ttl + ' دقائق ولمرة واحدة.\n\n' +
              'إذا ما طلبت الرمز تجاهل هذه الرسالة، ولا تعطيه لأي أحد.'
      };
    case 'welcome':
      return {
        subject: 'حسابك في ' + c.company + ' جاهز',
        pre: 'رقمك الوظيفي ' + c.empNo + '. ادخل به وارفع تقاريرك.',
        tag: 'حساب جديد',
        body:
          p_('أهلاً ' + esc_(c.name) + '،') +
          p_('تم تجهيز حسابك في بوابة التقارير. كل اللي تحتاجه للدخول هو رقمك الوظيفي، وبعدها يوصلك رمز تحقق على هذا الإيميل.') +
          codeBlock_(c.empNo, 'رقمك الوظيفي') +
          facts_([['القسم', c.dept], ['المسمى', c.title]]) +
          button_(site) +
          list_(['التقرير اليومي يُرسل قبل نهاية الدوام.', 'التقرير الأسبوعي يُرسل يوم الخميس.',
                 'لو رجع لك تقرير بملاحظة، تقدر تعدّله وترسله من جديد.']),
        text: 'أهلاً ' + c.name + '\nرقمك الوظيفي: ' + c.empNo + (c.site ? '\nالرابط: ' + c.site : '')
      };
    case 'returned':
      return {
        subject: 'ملاحظة على تقريرك ' + kindTxt + ' ' + c.ref,
        pre: 'التقرير ' + c.ref + ' يحتاج تعديل بسيط.',
        tag: 'يحتاج تعديل',
        body:
          p_('مرحباً ' + esc_(c.name) + '،') +
          p_('راجعت الإدارة تقريرك ' + kindTxt + ' عن <b dir="ltr">' + esc_(c.period) + '</b> وأرجعته لك مع الملاحظة التالية:') +
          quote_(c.note) +
          facts_([['رقم التقرير', c.ref], ['الفترة', c.period]]) +
          button_(c.site ? { href: c.site, text: 'تعديل التقرير' } : null) +
          aside_('بعد التعديل يرجع التقرير لقائمة المراجعة تلقائياً.'),
        text: 'التقرير ' + c.ref + ' رجع بملاحظة:\n' + c.note + (c.site ? '\n' + c.site : '')
      };
    case 'reminder':
      return {
        subject: 'تذكير: تقرير ' + c.period,
        pre: 'ما وصلنا تقريرك اليومي للحين.',
        tag: 'تذكير',
        body:
          p_('مرحباً ' + esc_(c.name) + '،') +
          p_('ما وصلنا تقريرك اليومي عن <b dir="ltr">' + esc_(c.period) + '</b>.' +
             (c.deadline ? ' آخر موعد للإرسال الساعة <b dir="ltr">' + esc_(c.deadline) + '</b>.' : '')) +
          button_(site) +
          aside_('لو أرسلته قبل شوي، تجاهل هذه الرسالة.'),
        text: 'تذكير: ما وصلنا تقريرك اليومي عن ' + c.period + (c.site ? '\n' + c.site : '')
      };
    case 'test':
      return {
        subject: 'رسالة تجريبية من ' + c.company,
        pre: 'خدمة الإيميل شغالة.',
        tag: 'اختبار',
        body: p_('خدمة الإيميل مربوطة وتشتغل. الموظفين بيوصلهم رمز الدخول من هذا الحساب.') +
              facts_([['وقت الإرسال', c.time]]),
        text: 'خدمة الإيميل شغالة.'
      };
  }
  return null;
}

function send_(c, m) {
  var opt = { to: c.to, subject: m.subject, name: c.company, body: m.text + '\n\n' + c.company };
  // رمز الدخول ينرسل نص عادي بدون تصميم: Gmail نادراً يحجبه ويوصل للوارد أسرع
  if (c.type !== 'code') opt.htmlBody = frame_(c, m);
  if (CONFIG.REPLY_TO) opt.replyTo = CONFIG.REPLY_TO;
  MailApp.sendEmail(opt);
}

/* ---------------------------- القالب ---------------------------- */

function frame_(c, m) {
  var co = esc_(c.company);
  var mark = c.logo
    ? '<img src="' + esc_(c.logo) + '" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;">'
    : '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="36" height="36" align="center" valign="middle" ' +
      'style="width:36px;height:36px;border-radius:9px;background:' + INK + ';color:' + ACCENT + ';font:700 17px ' + FONT + ';">' +
      esc_(c.company.charAt(0)) + '</td></tr></table>';
  var year = Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy');

  return '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only">' +
    '<title>' + esc_(m.subject) + '</title>' +
    '<style>@import url(https://fonts.googleapis.com/css2?family=Readex+Pro:wght@400;500;600;700&display=swap);' +
    '@media(max-width:560px){.pad{padding-left:22px!important;padding-right:22px!important}.dg{width:34px!important;font-size:22px!important}}</style>' +
    '</head><body style="margin:0;padding:0;background:' + PAPER + ';">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">' + esc_(m.pre) + '&#8204;&nbsp;'.repeat(40) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + PAPER + ';">' +
    '<tr><td align="center" style="padding:32px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;" dir="rtl">' +

    // الترويسة خارج البطاقة
    '<tr><td style="padding:0 6px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td align="right"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td style="padding-left:10px;">' + mark + '</td>' +
        '<td style="font:700 16px ' + FONT + ';color:' + INK + ';">' + co + '</td>' +
      '</tr></table></td>' +
      '<td align="left" style="font:500 12px ' + FONT + ';color:' + MUTED + ';">' + esc_(m.tag) + '</td>' +
    '</tr></table></td></tr>' +

    // البطاقة
    '<tr><td style="background:#ffffff;border:1px solid ' + LINE + ';border-radius:14px;">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
      '<tr><td style="height:5px;line-height:5px;font-size:0;border-radius:14px 14px 0 0;background:' + INK + ';">' +
        '<table role="presentation" width="28%" cellpadding="0" cellspacing="0" border="0" align="right"><tr><td style="height:5px;line-height:5px;font-size:0;background:' + ACCENT + ';border-radius:0 14px 0 0;">&nbsp;</td></tr></table>' +
      '</td></tr>' +
      '<tr><td class="pad" style="padding:30px 34px 30px;font:400 15px/1.8 ' + FONT + ';color:#33364d;text-align:right;">' + m.body + '</td></tr>' +
      '</table>' +
    '</td></tr>' +

    // التذييل
    '<tr><td style="padding:18px 8px 0;font:400 11.5px/1.8 ' + FONT + ';color:#9497aa;text-align:center;">' +
      'أُرسلت هذه الرسالة تلقائياً من بوابة التقارير في ' + co + ' إلى ' + esc_(c.to) + '<br>' +
      '&copy; ' + year + ' ' + co +
    '</td></tr>' +
    '</table></td></tr></table></body></html>';
}

function p_(html) { return '<p style="margin:0 0 14px;">' + html + '</p>'; }

function codeBlock_(value, caption) {
  var cells = String(value).split('').map(function (ch) {
    return '<td class="dg" width="42" align="center" style="width:42px;padding:10px 0;font:700 26px ' + MONO + ';color:' + INK +
      ';background:#f6f6fa;border:1px solid ' + LINE + ';border-radius:8px;">' + esc_(ch) + '</td>';
  }).join('<td width="6" style="width:6px;font-size:0;">&nbsp;</td>');
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" dir="ltr" style="margin:22px auto 8px;"><tr>' + cells + '</tr></table>' +
    '<p style="margin:0 0 22px;text-align:center;font-size:12.5px;color:' + MUTED + ';">' + esc_(caption) + '</p>';
}

function facts_(rows) {
  rows = rows.filter(function (r) { return r[1]; });
  if (!rows.length) return '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px;border-top:1px solid ' + LINE + ';">' +
    rows.map(function (r) {
      return '<tr><td style="padding:9px 0;border-bottom:1px solid ' + LINE + ';font:400 13px ' + FONT + ';color:' + MUTED + ';">' + esc_(r[0]) + '</td>' +
        '<td align="left" style="padding:9px 0;border-bottom:1px solid ' + LINE + ';font:500 13px ' + FONT + ';color:' + INK + ';"><span dir="auto">' + esc_(r[1]) + '</span></td></tr>';
    }).join('') + '</table>';
}

function button_(b) {
  if (!b) return '';
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 22px;"><tr>' +
    '<td style="background:' + INK + ';border-radius:9px;"><a href="' + esc_(b.href) + '" style="display:inline-block;padding:12px 24px;font:600 14px ' + FONT +
    ';color:#ffffff;text-decoration:none;">' + esc_(b.text) + '</a></td></tr></table>';
}

function quote_(t) {
  return '<div style="margin:4px 0 18px;padding:14px 16px;background:#fff7ee;border-right:3px solid ' + ACCENT + ';border-radius:6px;' +
    'font:400 14px/1.8 ' + FONT + ';color:#4a3b28;white-space:pre-line;">' + esc_(t) + '</div>';
}

function aside_(t) {
  return '<p style="margin:18px 0 0;padding-top:16px;border-top:1px dashed ' + LINE + ';font-size:12.5px;line-height:1.8;color:' + MUTED + ';">' + esc_(t) + '</p>';
}

function list_(items) {
  return '<ul style="margin:0;padding:0 18px 0 0;font-size:13.5px;color:#4b4f66;">' +
    items.map(function (i) { return '<li style="margin:0 0 6px;">' + esc_(i) + '</li>'; }).join('') + '</ul>';
}

/* ---------------------------- أدوات ---------------------------- */

function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function clip_(v, n, multiline) {
  var s = String(v == null ? '' : v);
  s = multiline ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]+/g, ' ') : s.replace(/[\u0000-\u001F\u007F]+/g, ' ');
  return s.trim().slice(0, n);
}
function https_(v) { var u = String(v || '').trim(); return /^https:\/\/[^\s"'<>]+$/.test(u) ? u.slice(0, 300) : ''; }
function lower_(x) { return String(x).toLowerCase(); }
function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  var r = 0;
  for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function reply_(msg) { return ContentService.createTextOutput(String(msg)).setMimeType(ContentService.MimeType.TEXT); }
