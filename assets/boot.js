/* مرصد — يشتغل قبل رسم الصفحة:
   1. الوضع الليلي/النهاري بدون وميض
   2. لو فيه جلسة محفوظة: شاشة تحميل بدل صفحة الدخول (ما تطلع صفحة الدخول لحظة مع التحديث) */
(function () {
  'use strict';
  var html = document.documentElement;

  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function pref() { try { return localStorage.getItem('mirsad-theme') || 'auto'; } catch (_) { return 'auto'; } }
  function apply(mode) {
    var dark = mode === 'dark' || (mode === 'auto' && media && media.matches);
    html.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14152a' : '#1d1f4b');
  }
  apply(pref());
  if (media && media.addEventListener) media.addEventListener('change', function () { if (pref() === 'auto') apply('auto'); });

  window.MirsadTheme = {
    get: pref,
    set: function (mode) { try { localStorage.setItem('mirsad-theme', mode); } catch (_) {} apply(mode); },
    isDark: function () { return html.getAttribute('data-theme') === 'dark'; }
  };

  // مفتاح الجلسة: صفحة الموظف أو لوحة الإدارة
  var key = html.getAttribute('data-session');
  var has = false;
  try { has = !!(key && (localStorage.getItem(key) || sessionStorage.getItem(key))); } catch (_) {}
  if (has) html.classList.add('booting');
  window.MirsadBoot = { done: function () { html.classList.remove('booting'); } };
  // احتياط: لو صار شي وما انتهى التحميل خلال 12 ثانية، نرجّع الصفحة طبيعية
  if (has) setTimeout(function () { html.classList.remove('booting'); }, 12000);
})();
