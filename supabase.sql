-- =====================================================================
--  مرصد — نظام تقارير الموظفين
--  قاعدة البيانات على Supabase
--
--  طريقة التشغيل:
--    Supabase  ←  SQL Editor  ←  New query  ←  الصق الملف كامل  ←  Run
--  تقدر تشغّله أكثر من مرة بأمان؛ ما يحذف أي موظف أو تقرير موجود.
--  (أول مرة فقط: لو لقى جداول النظام القديم اللي كان يدخل بالإيميل، يحذفها ويبدأ من جديد)
--
--  طريقة دخول الموظف:
--    1. اسم المستخدم + كلمة المرور (تعطيه إياها الإدارة)
--    2. رمز تحقق من 6 أرقام يوصله على واتساب في رقم جواله المسجّل
--    3. جلسة 12 ساعة
--
--  المحتوى:
--    1. الجداول
--    2. دوال مساعدة (أرقام، تواريخ، حدود المحاولات، واتساب)
--    3. دخول الموظف
--    4. تقارير الموظف: إرسال، تعديل، مرفقات، السجل الشخصي
--    5. دوال الإدارة: الموظفين، المراجعة، الإعدادات
--    6. الصلاحيات (RLS) والتخزين
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net   with schema extensions;


-- ---------------------------------------------------------------------
-- 0. الانتقال من النظام القديم (دخول بالإيميل) — يشتغل مرة وحدة فقط
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.staff') is not null and not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'staff' and column_name = 'username') then
    drop table if exists public.staff_codes, public.staff_sessions, public.report_files, public.reports,
                         public.upload_slots, public.ref_seq, public.rate_limits, public.audit_log,
                         public.reminder_log, public.staff cascade;
    delete from public.app_config where key in ('mailer_url', 'mailer_secret', 'admin_email');
    raise notice 'حُذفت بيانات النظام القديم';
  end if;
end $$;

drop function if exists public.request_code(text, text);
drop function if exists public.verify_code(text, text, text);
drop function if exists public.admin_send_welcome(text);
drop function if exists public.admin_remind(date);
drop function if exists public.admin_test_mail();
drop function if exists public._mail(jsonb);
drop function if exists public._mailer_ready();
drop function if exists public._mask_email(text);
drop function if exists public._norm_staff_insert();


-- ---------------------------------------------------------------------
-- 1. الجداول
-- ---------------------------------------------------------------------

-- الموظفين
--   emp_no    الرقم الوظيفي (2 إلى 8 أرقام، نص عشان الأصفار في البداية)
--   username  اسم المستخدم للدخول (حروف إنجليزية صغيرة وأرقام و . _ -)
--   phone     جوال الواتساب بالصيغة الدولية بدون + (مثال 966501234567)
--   pass_hash كلمة المرور مشفّرة bcrypt (ما تنحفظ كنص أبداً)
create table if not exists public.staff (
  emp_no          text primary key check (emp_no ~ '^[0-9]{2,8}$'),
  username        text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  full_name       text not null check (char_length(full_name) between 2 and 80),
  dept            text not null default '' check (char_length(dept) <= 60),
  job_title       text not null default '' check (char_length(job_title) <= 60),
  phone           text not null check (phone ~ '^[1-9][0-9]{7,14}$'),
  pass_hash       text not null,
  pass_changed_at timestamptz not null default now(),
  active          boolean not null default true,
  last_login_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- رمز الواتساب الحالي لكل موظف. challenge = إثبات إن كلمة المرور انكتبت صح قبل شوي
create table if not exists public.login_codes (
  emp_no          text primary key references public.staff (emp_no) on update cascade on delete cascade,
  challenge_hash  text not null unique,
  challenge_until timestamptz not null,
  code_hash       text not null,
  expires_at      timestamptz not null,
  attempts        int not null default 0,
  sent_at         timestamptz not null default now(),
  sent_count      int not null default 1,
  window_start    timestamptz not null default now()
);

-- الجلسات: نخزن بصمة التوكن (SHA-256) مو التوكن نفسه
create table if not exists public.staff_sessions (
  token_hash text primary key,
  emp_no     text not null references public.staff (emp_no) on update cascade on delete cascade,
  device     text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists staff_sessions_emp on public.staff_sessions (emp_no);

-- التقارير. الاسم والقسم يُحفظون نسخة وقت الإرسال (لو تغيّر الموظف أو انحذف يبقى التقرير صحيح)
create table if not exists public.reports (
  id           uuid primary key default gen_random_uuid(),
  ref          text not null unique,
  emp_no       text not null,
  full_name    text not null,
  dept         text not null default '',
  kind         text not null check (kind in ('daily', 'weekly')),
  period_start date not null,
  period_end   date not null,
  done         text not null check (char_length(done) between 5 and 4000),
  next_steps   text not null default '' check (char_length(next_steps) <= 2000),
  blockers     text not null default '' check (char_length(blockers) <= 2000),
  hours        numeric(4, 1) check (hours is null or (hours >= 0 and hours <= 80)),
  progress     smallint check (progress is null or progress between 0 and 100),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'returned')),
  review_note  text not null default '' check (char_length(review_note) <= 1000),
  reviewed_by  text not null default '',
  reviewed_at  timestamptz,
  revision     int not null default 1,
  submitted_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (emp_no, kind, period_start)
);
create index if not exists reports_by_period on public.reports (period_start desc, submitted_at desc);
create index if not exists reports_by_status on public.reports (status, submitted_at desc);

create table if not exists public.report_files (
  id         bigserial primary key,
  report_id  uuid not null references public.reports (id) on delete cascade,
  path       text not null unique,
  file_name  text not null,
  file_type  text not null,
  file_size  bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists report_files_by_report on public.report_files (report_id);

-- مسار محجوز لرفع ملف واحد (صالح 15 دقيقة، يُستخدم مرة وحدة)
create table if not exists public.upload_slots (
  slot       text primary key,
  emp_no     text not null,
  path       text not null unique,
  file_name  text not null,
  file_type  text not null,
  expires_at timestamptz not null,
  used       boolean not null default false
);

create table if not exists public.ref_seq      (yymm text primary key, seq int not null default 0);
create table if not exists public.rate_limits  (key text primary key, hits int not null default 0,
                                                window_start timestamptz not null default now(), blocked_until timestamptz);
create table if not exists public.audit_log    (id bigserial primary key, at timestamptz not null default now(),
                                                kind text not null default 'security' check (kind in ('security', 'admin')),
                                                actor text not null default '', msg text not null);
create table if not exists public.admins       (user_id uuid primary key references auth.users (id) on delete cascade,
                                                email text not null default '', created_at timestamptz not null default now());
create table if not exists public.app_config   (key text primary key, value text not null);

-- كل رسالة واتساب طلعت، ورقم الطلب في pg_net عشان نعرف وش رد Meta
create table if not exists public.wa_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  kind       text not null check (kind in ('login', 'test')),
  emp_no     text not null default '',
  phone      text not null,
  request_id bigint
);

-- الأسرار (توكن واتساب) في مخطط خاص ما يوصله المتصفح أبداً
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.secrets (key text primary key, value text not null);

alter table public.staff          enable row level security;
alter table public.login_codes    enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.reports        enable row level security;
alter table public.report_files   enable row level security;
alter table public.upload_slots   enable row level security;
alter table public.ref_seq        enable row level security;
alter table public.rate_limits    enable row level security;
alter table public.audit_log      enable row level security;
alter table public.admins         enable row level security;
alter table public.app_config     enable row level security;
alter table public.wa_log         enable row level security;

-- الإعدادات الافتراضية (ما تنكتب فوق قيمة موجودة)
insert into public.app_config (key, value) values
  ('company_name',     'مرصد'),
  ('site_url',         'https://brazilianbrown91-web.github.io/reports/'),
  ('logo_url',         'https://brazilianbrown91-web.github.io/reports/assets/mark-192.png'),
  ('daily_deadline',   '17:00'),
  ('admin_setup_code', upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12))),
  ('wa_phone_id',      ''),
  ('wa_template',      'login_code'),
  ('wa_lang',          'ar'),
  ('wa_api_version',   'v23.0')
on conflict (key) do nothing;


-- ---------------------------------------------------------------------
-- 2. دوال مساعدة
-- ---------------------------------------------------------------------

create or replace function public._touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- الموظف: "آخر تعديل" يتغير مع البيانات الأساسية فقط، مو مع تسجيل الدخول
create or replace function public._touch_staff() returns trigger language plpgsql as $$
begin
  if (new.emp_no, new.username, new.full_name, new.dept, new.job_title, new.phone, new.active, new.pass_hash)
     is distinct from (old.emp_no, old.username, old.full_name, old.dept, old.job_title, old.phone, old.active, old.pass_hash) then
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists staff_touch   on public.staff;
drop trigger if exists reports_touch on public.reports;
create trigger staff_touch   before update on public.staff   for each row execute function public._touch_staff();
create trigger reports_touch before update on public.reports for each row execute function public._touch();

-- لو تغيّر الرقم الوظيفي من لوحة الإدارة، تنتقل تقارير الموظف للرقم الجديد
create or replace function public._staff_renumber() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.reports set emp_no = new.emp_no where emp_no = old.emp_no;
  return new;
end $$;
drop trigger if exists staff_renumber on public.staff;
create trigger staff_renumber after update of emp_no on public.staff
  for each row when (old.emp_no is distinct from new.emp_no) execute function public._staff_renumber();

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public._fail(p_msg text, p_code text default '') returns jsonb
language sql immutable as $$
  select jsonb_build_object('ok', false, 'message', p_msg, 'code', p_code);
$$;

-- يحوّل الأرقام العربية والفارسية للإنجليزية ويشيل المسافات
create or replace function public._digits(p text) returns text
language sql immutable as $$
  select regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\s+', '', 'g');
$$;

-- سطر واحد بدون رموز تحكم
create or replace function public._line(p text, n int) returns text
language sql immutable as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g')), n);
$$;

-- نص متعدد الأسطر: نحافظ على السطور ونشيل باقي رموز التحكم
create or replace function public._text(p text, n int) returns text
language sql immutable as $$
  select left(btrim(regexp_replace(regexp_replace(replace(coalesce(p, ''), E'\r', ''), '[\x01-\x09\x0B-\x1F\x7F]+', ' ', 'g'), E'\n{3,}', E'\n\n', 'g')), n);
$$;

create or replace function public._username(p text) returns text
language sql immutable as $$ select lower(btrim(coalesce(p, ''))); $$;

-- الجوال للصيغة الدولية بدون +
--   05xxxxxxxx / 5xxxxxxxx  ←  9665xxxxxxxx (السعودية)
--   +XXX / 00XXX            ←  XXX
create or replace function public._phone(p text) returns text
language sql immutable as $$
  select case
    when v ~ '^05[0-9]{8}$' then '966' || substr(v, 2)
    when v ~ '^5[0-9]{8}$'  then '966' || v
    when v ~ '^00'          then substr(v, 3)
    else v end
  from (select regexp_replace(public._digits(p), '[^0-9]', '', 'g') as v) x;
$$;

create or replace function public._phone_ok(p text) returns boolean
language sql immutable as $$
  select p ~ '^[1-9][0-9]{7,14}$' and (p !~ '^966' or p ~ '^9665[0-9]{8}$');
$$;

-- للعرض: ‎+966 5•• ••• •67
create or replace function public._mask_phone(p text) returns text
language sql immutable as $$
  select case when coalesce(p, '') = '' then ''
              when p ~ '^9665[0-9]{8}$' then '+966 5•• ••• •' || right(p, 2)
              else '+' || left(p, 3) || ' •••• ' || right(p, 2) end;
$$;

create or replace function public._today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date; $$;

-- بداية الأسبوع (الأحد)
create or replace function public._week_start(d date) returns date
language sql immutable as $$ select d - extract(dow from d)::int; $$;

create or replace function public._token() returns text
language sql volatile as $$ select encode(extensions.gen_random_bytes(32), 'hex'); $$;

create or replace function public._hash(p text) returns text
language sql immutable as $$ select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex'); $$;

create or replace function public._bcrypt(p text) returns text
language sql volatile as $$ select extensions.crypt(p, extensions.gen_salt('bf', 10)); $$;

-- كلمة مرور عشوائية سهلة القراءة: Kq7m-x3Tp-9Rv (بدون 0 O 1 l I)
create or replace function public._gen_password() returns text
language plpgsql volatile as $$
declare
  a constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  b bytea; v text;
begin
  loop
    b := extensions.gen_random_bytes(11); v := '';
    for i in 0..10 loop
      v := v || substr(a, (get_byte(b, i) % length(a)) + 1, 1);
      if i in (3, 7) then v := v || '-'; end if;
    end loop;
    exit when v ~ '[0-9]' and v ~ '[a-z]' and v ~ '[A-Z]';
  end loop;
  return v;
end $$;

-- عنوان IP الفعلي من ترويسات Supabase (المتصفح ما يقدر يزوّرها)
create or replace function public._client_ip() returns text
language plpgsql stable as $$
declare h json; v text;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then h := null;
  end;
  v := btrim(coalesce(h ->> 'cf-connecting-ip',
                      nullif(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), ''),
                      h ->> 'x-real-ip', ''));
  return case when v ~ '^[0-9a-fA-F:.]{3,45}$' then v else 'unknown' end;
end $$;

-- رمز عشوائي 6 أرقام (بدون الرموز السهلة مثل 111111 أو 123456)
create or replace function public._random_code() returns text
language plpgsql volatile as $$
declare v text;
begin
  loop
    v := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    exit when not (v ~ '^([0-9])\1{5}$' or position(v in '01234567890') > 0 or position(v in '09876543210') > 0);
  end loop;
  return v;
end $$;

-- حدود المحاولات: كم دقيقة باقية على الحظر (0 = مسموح)
create or replace function public._rl_wait(p_key text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select ceil(extract(epoch from (blocked_until - now())) / 60)::int
                   from public.rate_limits where key = p_key and blocked_until > now()), 0);
$$;

-- يسجل محاولة. لو وصلت p_max خلال p_window دقيقة ← حظر p_block دقيقة ويرجع true
create or replace function public._rl_hit(p_key text, p_max int, p_window int, p_block int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  insert into public.rate_limits as r (key, hits, window_start) values (p_key, 1, now())
  on conflict (key) do update
    set hits = case when r.window_start < now() - make_interval(mins => p_window) then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - make_interval(mins => p_window) then now() else r.window_start end
  returning hits into v;
  if v >= p_max then
    update public.rate_limits set hits = 0, window_start = now(), blocked_until = now() + make_interval(mins => p_block) where key = p_key;
    return true;
  end if;
  return false;
end $$;

create or replace function public._rl_hits(p_key text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select hits from public.rate_limits where key = p_key), 0);
$$;

create or replace function public._log(p_kind text, p_msg text, p_actor text default '') returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (kind, actor, msg) values (p_kind, coalesce(p_actor, ''), p_msg);
$$;

create or replace function public._cfg(p_key text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_config where key = p_key), '');
$$;

create or replace function public._secret(p_key text) returns text
language sql stable security definer set search_path = public, private as $$
  select coalesce((select value from private.secrets where key = p_key), '');
$$;

-- واتساب جاهز؟ (معرّف رقم الإرسال + التوكن)
create or replace function public._wa_ready() returns boolean
language sql stable security definer set search_path = public as $$
  select public._cfg('wa_phone_id') ~ '^[0-9]{5,25}$' and public._secret('wa_token') <> '';
$$;

-- يرسل رمز التحقق بقالب المصادقة (Authentication) من WhatsApp Cloud API.
-- الطلب يطلع بعد ما تنحفظ العملية (pg_net)، ورقمه ينحفظ في wa_log عشان نعرف الرد.
create or replace function public._wa_send(p_phone text, p_code text, p_kind text, p_emp text default '') returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public._wa_ready() then return null; end if;
  select net.http_post(
    url := 'https://graph.facebook.com/' || public._cfg('wa_api_version') || '/' || public._cfg('wa_phone_id') || '/messages',
    body := jsonb_build_object(
      'messaging_product', 'whatsapp',
      'recipient_type', 'individual',
      'to', p_phone,
      'type', 'template',
      'template', jsonb_build_object(
        'name', public._cfg('wa_template'),
        'language', jsonb_build_object('code', public._cfg('wa_lang')),
        'components', jsonb_build_array(
          jsonb_build_object('type', 'body', 'parameters', jsonb_build_array(jsonb_build_object('type', 'text', 'text', p_code))),
          jsonb_build_object('type', 'button', 'sub_type', 'url', 'index', '0',
                             'parameters', jsonb_build_array(jsonb_build_object('type', 'text', 'text', p_code)))))),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || public._secret('wa_token')),
    timeout_milliseconds := 10000) into v_id;
  insert into public.wa_log (kind, emp_no, phone, request_id) values (p_kind, coalesce(p_emp, ''), p_phone, v_id);
  return v_id;
end $$;

-- الموظف صاحب الجلسة (ولو الجلسة منتهية يرجع null)
create or replace function public._session_staff(p_token text) returns public.staff
language sql stable security definer set search_path = public as $$
  select s.* from public.staff_sessions x join public.staff s on s.emp_no = x.emp_no
  where x.token_hash = public._hash(p_token) and x.expires_at > now() and s.active limit 1;
$$;

create or replace function public.upload_slot_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.upload_slots where path = p_name and not used and expires_at > now());
$$;

create or replace function public._me(s public.staff) returns jsonb
language sql stable as $$
  select jsonb_build_object('empNo', s.emp_no, 'username', s.username, 'name', s.full_name, 'dept', s.dept,
                            'title', s.job_title, 'phone', public._mask_phone(s.phone));
$$;


-- ---------------------------------------------------------------------
-- 3. دخول الموظف
-- ---------------------------------------------------------------------
--  الحماية:
--    - نفس الرسالة لو اسم المستخدم غلط أو كلمة المرور غلط
--    - 5 كلمات مرور خاطئة على نفس الاسم ← إيقافه 15 دقيقة (حتى لو الاسم غير موجود، عشان ما ينكشف)
--    - 30 محاولة خاطئة من نفس الجهاز خلال ساعة ← إيقاف الجهاز ساعة
--    - الرمز: 5 دقائق، 5 محاولات، دقيقة بين كل إرسال، 5 رسائل بالساعة
--    - هجوم موزّع (300 خطأ في 10 دقائق على النظام كله) ← إيقاف الدخول 15 دقيقة

create or replace function public._lock_msg(p_min int) returns text
language sql immutable as $$
  select 'تم إيقاف الدخول لهذا الحساب مؤقتاً بسبب محاولات خاطئة. حاول بعد ' || greatest(1, p_min) || ' دقيقة';
$$;

-- يرسل رمز جديد ويرجع challenge جديد (لو p_challenge فاضي) أو يكمل على نفس الـ challenge
create or replace function public._issue_code(s public.staff, p_challenge text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c       public.login_codes;
  v_code  text;
  v_chal  text := coalesce(nullif(p_challenge, ''), public._token());
  c_ttl   constant int := 300;   -- صلاحية الرمز: 5 دقائق
  c_gap   constant int := 60;    -- أقل فترة بين رسالتين
  v_wait  int;
begin
  select * into c from public.login_codes where emp_no = s.emp_no for update;

  -- رمز انرسل قبل أقل من دقيقة: ما نرسل ثاني، بس نربط الـ challenge الجديد فيه
  if found and c.expires_at > now() and c.sent_at > now() - make_interval(secs => c_gap) then
    update public.login_codes set challenge_hash = public._hash(v_chal),
           challenge_until = greatest(challenge_until, now() + interval '15 minutes')
    where emp_no = s.emp_no;
    v_wait := ceil(c_gap - extract(epoch from (now() - c.sent_at)))::int;
    return jsonb_build_object('ok', true, 'challenge', v_chal, 'phone', public._mask_phone(s.phone),
      'cooldown', v_wait, 'ttl', floor(extract(epoch from (c.expires_at - now())))::int, 'resent', false);
  end if;
  if found and c.window_start > now() - interval '1 hour' and c.sent_count >= 5 then
    return public._fail('طلبت رموز كثيرة خلال ساعة. حاول بعد ' ||
      greatest(1, ceil(extract(epoch from (c.window_start + interval '1 hour' - now())) / 60))::int || ' دقيقة', 'BLOCKED');
  end if;
  if public._rl_hit('wa:day', 1000, 1440, 60) then
    perform public._log('security', 'إيقاف رسائل الواتساب ساعة: وصل الحد اليومي (1000)');
    return public._fail('تم إيقاف إرسال الرموز مؤقتاً. حاول بعد ساعة', 'BLOCKED');
  end if;

  v_code := public._random_code();
  insert into public.login_codes as t (emp_no, challenge_hash, challenge_until, code_hash, expires_at, attempts, sent_at, sent_count, window_start)
  values (s.emp_no, public._hash(v_chal), now() + interval '15 minutes', public._bcrypt(v_code),
          now() + make_interval(secs => c_ttl), 0, now(), 1, now())
  on conflict (emp_no) do update set
    challenge_hash = excluded.challenge_hash,
    challenge_until = greatest(t.challenge_until, excluded.challenge_until),
    code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = now(),
    sent_count   = case when t.window_start > now() - interval '1 hour' then t.sent_count + 1 else 1 end,
    window_start = case when t.window_start > now() - interval '1 hour' then t.window_start else now() end;

  perform public._wa_send(s.phone, v_code, 'login', s.emp_no);
  return jsonb_build_object('ok', true, 'challenge', v_chal, 'phone', public._mask_phone(s.phone),
                            'cooldown', c_gap, 'ttl', c_ttl, 'resent', true);
end $$;

-- الخطوة 1: اسم المستخدم + كلمة المرور ← رمز على واتساب
create or replace function public.login_start(p_user text, p_pass text, p_device text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ip   text := public._client_ip();
  v_user text := public._username(p_user);
  v_pass text := coalesce(p_pass, '');
  v_key  text;
  v_wait int;
  v_ok   boolean := false;
  v_left int;
  s      public.staff;
begin
  if v_user = '' or v_pass = '' then
    return public._fail('اكتب اسم المستخدم وكلمة المرور');
  end if;
  if not public._wa_ready() then
    return public._fail('خدمة رمز التحقق غير مفعّلة حالياً. تواصل مع الإدارة', 'WA');
  end if;
  v_user := left(v_user, 40);
  v_key  := 'user:' || v_user;

  v_wait := greatest(public._rl_wait('ip:' || v_ip), public._rl_wait('fail:all'));
  if v_wait > 0 then
    return public._fail('محاولات كثيرة من هذا الجهاز. حاول بعد ' || v_wait || ' دقيقة', 'BLOCKED');
  end if;
  v_wait := public._rl_wait(v_key);
  if v_wait > 0 then
    return public._fail(public._lock_msg(v_wait), 'LOCKED');
  end if;

  select * into s from public.staff where username = v_user;
  if found and char_length(v_pass) <= 72 then
    v_ok := s.pass_hash = extensions.crypt(v_pass, s.pass_hash);
  else
    perform extensions.crypt(v_pass, extensions.gen_salt('bf', 10));   -- نفس الوقت تقريباً في كل الحالات
  end if;

  if not v_ok then
    if public._rl_hit('ip:' || v_ip, 30, 60, 60) then
      perform public._log('security', 'إيقاف الجهاز ' || v_ip || ' ساعة بعد 30 محاولة دخول خاطئة');
    end if;
    if public._rl_hit('fail:all', 300, 10, 15) then
      perform public._log('security', 'محاولات خاطئة كثيرة على النظام كله: إيقاف الدخول 15 دقيقة');
    end if;
    if public._rl_hit(v_key, 5, 15, 15) then
      perform public._log('security', 'إيقاف الدخول باسم ' || v_user || ' لمدة 15 دقيقة بعد 5 كلمات مرور خاطئة (IP ' || v_ip || ')');
      return public._fail(public._lock_msg(15), 'LOCKED');
    end if;
    v_left := 5 - public._rl_hits(v_key);
    return public._fail('اسم المستخدم أو كلمة المرور غير صحيحة' ||
      case when v_left <= 2 then '. باقي ' || case v_left when 1 then 'محاولة وحدة' else 'محاولتين' end || ' قبل إيقاف الحساب مؤقتاً' else '' end,
      'BADPASS');
  end if;

  if not s.active then
    return public._fail('حسابك موقوف. تواصل مع الإدارة', 'INACTIVE');
  end if;
  delete from public.rate_limits where key = v_key;
  return public._issue_code(s, null);
end $$;

-- إعادة إرسال الرمز (يحتاج الـ challenge من الخطوة 1)
create or replace function public.login_resend(p_challenge text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.login_codes; s public.staff;
begin
  select * into c from public.login_codes
  where challenge_hash = public._hash(p_challenge) and challenge_until > now() for update;
  if not found then return public._fail('انتهت مهلة الدخول. اكتب اسم المستخدم وكلمة المرور من جديد', 'RESTART'); end if;
  select * into s from public.staff where emp_no = c.emp_no and active;
  if not found then return public._fail('حسابك موقوف. تواصل مع الإدارة', 'INACTIVE'); end if;
  return public._issue_code(s, p_challenge);
end $$;

-- الخطوة 2: التحقق من الرمز وفتح جلسة (12 ساعة)
create or replace function public.login_verify(p_challenge text, p_code text, p_device text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ip   text := public._client_ip();
  v_code text := public._digits(p_code);
  v_wait int;
  v_ok   boolean;
  v_tok  text;
  v_left int;
  s      public.staff;
  c      public.login_codes;
begin
  v_wait := greatest(public._rl_wait('ip:' || v_ip), public._rl_wait('fail:all'));
  if v_wait > 0 then
    return public._fail('محاولات كثيرة من هذا الجهاز. حاول بعد ' || v_wait || ' دقيقة', 'BLOCKED');
  end if;
  if v_code !~ '^[0-9]{6}$' then return public._fail('رمز التحقق 6 أرقام'); end if;

  select * into c from public.login_codes
  where challenge_hash = public._hash(p_challenge) and challenge_until > now() for update;
  if not found then
    perform extensions.crypt(v_code, extensions.gen_salt('bf', 10));
    return public._fail('انتهت مهلة الدخول. اكتب اسم المستخدم وكلمة المرور من جديد', 'RESTART');
  end if;
  if c.expires_at <= now() then
    return public._fail('انتهت صلاحية الرمز. اضغط «إعادة الإرسال»', 'EXPIRED');
  end if;

  v_ok := c.code_hash = extensions.crypt(v_code, c.code_hash);
  if not v_ok then
    if public._rl_hit('ip:' || v_ip, 30, 60, 60) then
      perform public._log('security', 'إيقاف الجهاز ' || v_ip || ' ساعة بعد محاولات خاطئة متكررة');
    end if;
    if public._rl_hit('fail:all', 300, 10, 15) then
      perform public._log('security', 'محاولات خاطئة كثيرة على النظام كله: إيقاف الدخول 15 دقيقة');
    end if;
    if c.attempts + 1 >= 5 then
      delete from public.login_codes where emp_no = c.emp_no;
      perform public._log('security', 'إلغاء رمز الدخول للموظف ' || c.emp_no || ' بعد 5 محاولات خاطئة (IP ' || v_ip || ')');
      return public._fail('أدخلت رمز خاطئ 5 مرات. سجّل دخولك من جديد', 'RESTART');
    end if;
    update public.login_codes set attempts = c.attempts + 1 where emp_no = c.emp_no;
    v_left := 5 - (c.attempts + 1);
    return public._fail('الرمز غير صحيح' || case when v_left <= 2 then '. باقي ' || case v_left when 1 then 'محاولة وحدة' else 'محاولتين' end else '' end, 'BADCODE');
  end if;

  select * into s from public.staff where emp_no = c.emp_no and active;
  delete from public.login_codes where emp_no = c.emp_no;
  if not found then return public._fail('حسابك موقوف. تواصل مع الإدارة', 'INACTIVE'); end if;

  update public.staff set last_login_at = now() where emp_no = s.emp_no;
  delete from public.staff_sessions where expires_at < now();
  v_tok := public._token();
  insert into public.staff_sessions (token_hash, emp_no, device, expires_at)
  values (public._hash(v_tok), s.emp_no, public._line(p_device, 60), now() + interval '12 hours');
  return jsonb_build_object('ok', true, 'token', v_tok, 'me', public._me(s));
end $$;

create or replace function public.session_info(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._session_staff(p_token);
  if s.emp_no is null then return public._fail('انتهت الجلسة. سجّل دخولك من جديد', 'SESSION'); end if;
  return jsonb_build_object('ok', true, 'me', public._me(s),
    'deadline', public._cfg('daily_deadline'), 'company', public._cfg('company_name'), 'today', public._today());
end $$;

create or replace function public.sign_out(p_token text) returns jsonb
language sql security definer set search_path = public as $$
  delete from public.staff_sessions where token_hash = public._hash(p_token);
  select jsonb_build_object('ok', true);
$$;

-- اسم الجهة للصفحة قبل تسجيل الدخول
create or replace function public.public_info() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'company', public._cfg('company_name'), 'wa', public._wa_ready());
$$;

-- ---------------------------------------------------------------------
-- 4. تقارير الموظف
-- ---------------------------------------------------------------------

create or replace function public._report_json(r public.reports, p_admin boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', r.id, 'ref', r.ref, 'kind', r.kind, 'periodStart', r.period_start, 'periodEnd', r.period_end,
    'done', r.done, 'next', r.next_steps, 'blockers', r.blockers, 'hours', r.hours, 'progress', r.progress,
    'status', r.status, 'note', r.review_note, 'reviewedAt', r.reviewed_at, 'revision', r.revision,
    'submittedAt', r.submitted_at,
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'type', f.file_type, 'size', f.file_size)
                                        order by f.id) from public.report_files f where f.report_id = r.id), '[]'::jsonb));
$$;

-- تقارير الموظف نفسه (آخر 120 يوم)
create or replace function public.my_reports(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._session_staff(p_token);
  if s.emp_no is null then return public._fail('انتهت الجلسة. سجّل دخولك من جديد', 'SESSION'); end if;
  return jsonb_build_object('ok', true, 'today', public._today(),
    'reports', coalesce((select jsonb_agg(public._report_json(r) order by r.period_start desc, r.kind)
                         from public.reports r
                         where r.emp_no = s.emp_no and r.period_start > public._today() - 120), '[]'::jsonb));
end $$;

-- حجز مسار لرفع ملف
create or replace function public.prepare_upload(p_token text, p_type text, p_size bigint, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s      public.staff;
  v_ext  text;
  v_slot text := public._token();
  v_path text;
begin
  s := public._session_staff(p_token);
  if s.emp_no is null then return public._fail('انتهت الجلسة. سجّل دخولك من جديد', 'SESSION'); end if;
  v_ext := case p_type
    when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png'
    when 'image/webp' then 'webp' when 'image/heic' then 'heic'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then 'xlsx'
    when 'application/vnd.openxmlformats-officedocument.presentationml.presentation' then 'pptx'
    else null end;
  if v_ext is null then return public._fail('نوع الملف غير مدعوم'); end if;
  if coalesce(p_size, 0) <= 0 or p_size > 10485760 then return public._fail('حجم الملف لازم يكون أقل من 10 ميجا'); end if;
  if public._rl_hit('up:' || s.emp_no, 60, 60, 30) then
    perform public._log('security', 'إيقاف الرفع 30 دقيقة للموظف ' || s.emp_no || ' (60 ملف خلال ساعة)');
  end if;
  if public._rl_wait('up:' || s.emp_no) > 0 then return public._fail('رفعت ملفات كثيرة. حاول بعد شوي', 'BLOCKED'); end if;

  delete from public.upload_slots where expires_at < now() - interval '1 day';
  v_path := to_char(public._today(), 'YYYY-MM') || '/' || s.emp_no || '/' || substr(v_slot, 1, 24) || '.' || v_ext;
  insert into public.upload_slots (slot, emp_no, path, file_name, file_type, expires_at)
  values (public._hash(v_slot), s.emp_no, v_path, coalesce(nullif(public._line(p_name, 120), ''), 'ملف.' || v_ext), p_type,
          now() + interval '15 minutes');
  return jsonb_build_object('ok', true, 'slot', v_slot, 'path', v_path);
end $$;

-- إرسال تقرير جديد أو تعديل تقرير (لو ما انعتمد)
-- p jsonb: kind, periodStart, done, next, blockers, hours, progress, slots[], removeFiles[]
create or replace function public.save_report(p_token text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s        public.staff;
  r        public.reports;
  v_kind   text := coalesce(p ->> 'kind', '');
  v_start  date;
  v_end    date;
  v_today  date := public._today();
  v_done   text := public._text(p ->> 'done', 4000);
  v_next   text := public._text(p ->> 'next', 2000);
  v_block  text := public._text(p ->> 'blockers', 2000);
  v_hours  numeric;
  v_prog   int;
  v_slot   text;
  v_size   bigint;
  v_files  int;
  v_new    boolean;
  v_yymm   text;
  v_seq    int;
  u        public.upload_slots;
begin
  s := public._session_staff(p_token);
  if s.emp_no is null then return public._fail('انتهت الجلسة. سجّل دخولك من جديد', 'SESSION'); end if;

  if v_kind not in ('daily', 'weekly') then return public._fail('نوع التقرير غير صحيح'); end if;
  begin
    v_start := (p ->> 'periodStart')::date;
  exception when others then return public._fail('التاريخ غير صحيح');
  end;
  if v_start is null then return public._fail('اختر التاريخ'); end if;

  if v_kind = 'daily' then
    if v_start > v_today then return public._fail('ما تقدر ترسل تقرير ليوم ما جا'); end if;
    if v_start < v_today - 7 then return public._fail('التقرير اليومي يُرسل خلال 7 أيام فقط'); end if;
    v_end := v_start;
  else
    v_start := public._week_start(v_start);
    if v_start > v_today then return public._fail('ما تقدر ترسل تقرير لأسبوع ما بدأ'); end if;
    if v_start < public._week_start(v_today) - 28 then return public._fail('التقرير الأسبوعي يُرسل خلال 4 أسابيع فقط'); end if;
    v_end := v_start + 6;
  end if;

  if char_length(v_done) < 5 then return public._fail('اكتب وش أنجزت (5 أحرف على الأقل)'); end if;

  if nullif(p ->> 'hours', '') is not null then
    begin v_hours := round((p ->> 'hours')::numeric, 1);
    exception when others then return public._fail('عدد الساعات غير صحيح'); end;
    if v_hours < 0 or v_hours > (case when v_kind = 'daily' then 24 else 80 end) then
      return public._fail('عدد الساعات غير منطقي');
    end if;
  end if;
  if nullif(p ->> 'progress', '') is not null then
    begin v_prog := (p ->> 'progress')::int;
    exception when others then return public._fail('نسبة الإنجاز غير صحيحة'); end;
    if v_prog < 0 or v_prog > 100 then return public._fail('نسبة الإنجاز من 0 إلى 100'); end if;
  end if;

  select * into r from public.reports where emp_no = s.emp_no and kind = v_kind and period_start = v_start for update;
  v_new := not found;

  if not v_new and r.status = 'approved' then
    return public._fail('هذا التقرير معتمد وما يتعدّل. رقمه ' || r.ref, 'LOCKED');
  end if;

  if v_new then
    if public._rl_hit('rep:' || s.emp_no, 30, 60, 30) then
      return public._fail('أرسلت تقارير كثيرة خلال وقت قصير. حاول بعد شوي', 'BLOCKED');
    end if;
    v_yymm := to_char(v_today, 'YYMM');
    insert into public.ref_seq as q (yymm, seq) values (v_yymm, 1)
    on conflict (yymm) do update set seq = q.seq + 1 returning seq into v_seq;
    insert into public.reports (ref, emp_no, full_name, dept, kind, period_start, period_end, done, next_steps, blockers, hours, progress)
    values ((case when v_kind = 'daily' then 'D' else 'W' end) || v_yymm || '-' || lpad(v_seq::text, 4, '0'),
            s.emp_no, s.full_name, s.dept, v_kind, v_start, v_end, v_done, v_next, v_block, v_hours, v_prog)
    returning * into r;
  else
    update public.reports set
      full_name = s.full_name, dept = s.dept, done = v_done, next_steps = v_next, blockers = v_block,
      hours = v_hours, progress = v_prog,
      revision = case when r.status = 'returned' then r.revision + 1 else r.revision end,
      status = 'pending', submitted_at = now()
    where id = r.id returning * into r;
    -- حذف مرفقات اختارها الموظف (السجل فقط؛ الملف ينحذف من التخزين بالتنظيف الدوري أو من الإدارة)
    delete from public.report_files
    where report_id = r.id
      and id in (select (x)::bigint from jsonb_array_elements_text(coalesce(p -> 'removeFiles', '[]'::jsonb)) x where x ~ '^[0-9]{1,18}$');
  end if;

  -- ربط الملفات المرفوعة
  for v_slot in select x from jsonb_array_elements_text(coalesce(p -> 'slots', '[]'::jsonb)) x limit 10 loop
    select * into u from public.upload_slots where slot = public._hash(v_slot) and emp_no = s.emp_no and not used and expires_at > now() for update;
    if not found then continue; end if;
    select (o.metadata ->> 'size')::bigint into v_size from storage.objects o where o.bucket_id = 'report-files' and o.name = u.path;
    if not found then continue; end if;
    select count(*) into v_files from public.report_files where report_id = r.id;
    exit when v_files >= 5;
    update public.upload_slots set used = true where slot = u.slot;
    insert into public.report_files (report_id, path, file_name, file_type, file_size)
    values (r.id, u.path, u.file_name, u.file_type, coalesce(v_size, 0));
  end loop;

  return jsonb_build_object('ok', true, 'created', v_new, 'report', public._report_json(r));
end $$;


-- ---------------------------------------------------------------------
-- 5. الإدارة
-- ---------------------------------------------------------------------

create or replace function public._admin_email() returns text
language sql stable as $$ select coalesce(auth.jwt() ->> 'email', ''); $$;

create or replace function public._require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not admin' using errcode = '42501'; end if;
end $$;

-- النظام ما فيه مسؤول للحين؟ (صفحة الدخول تطلب رمز التفعيل)
create or replace function public.admin_setup_needed() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.admins);
$$;

-- أول مسؤول يحتاج رمز التفعيل اللي يظهر في نتيجة هذا الملف.
create or replace function public.claim_admin(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ip text := public._client_ip();
begin
  if v_uid is null then return public._fail('سجّل دخولك أولاً'); end if;
  if exists (select 1 from public.admins where user_id = v_uid) then return jsonb_build_object('ok', true); end if;
  if exists (select 1 from public.admins) then return public._fail('حسابك ما له صلاحية إدارة', 'NOTADMIN'); end if;
  if public._rl_wait('claim:' || v_ip) > 0 then return public._fail('محاولات كثيرة. حاول بعد ساعة', 'BLOCKED'); end if;
  if upper(btrim(coalesce(p_code, ''))) <> public._cfg('admin_setup_code') then
    if public._rl_hit('claim:' || v_ip, 5, 60, 60) then
      perform public._log('security', 'إيقاف تفعيل المسؤول ساعة من ' || v_ip || ' بعد 5 رموز خاطئة');
    end if;
    perform public._log('security', 'رمز تفعيل خاطئ من ' || public._admin_email() || ' (IP ' || v_ip || ')');
    return public._fail('رمز التفعيل غير صحيح');
  end if;
  insert into public.admins (user_id, email) values (v_uid, public._admin_email());
  perform public._log('admin', 'تفعيل أول مسؤول', public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- إضافة مسؤول جديد (لازم يكون مسجل في Supabase Auth أولاً)
create or replace function public.admin_add(p_email text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare v_uid uuid; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  perform public._require_admin();
  select id into v_uid from auth.users where lower(email) = v_email;
  if v_uid is null then return public._fail('ما فيه مستخدم بهذا الإيميل في Supabase Auth'); end if;
  insert into public.admins (user_id, email) values (v_uid, v_email) on conflict (user_id) do nothing;
  perform public._log('admin', 'إضافة مسؤول ' || v_email, public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- ---------- الموظفين ----------

create or replace function public._staff_json(s public.staff) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'empNo', s.emp_no, 'username', s.username, 'name', s.full_name, 'dept', s.dept, 'title', s.job_title,
    'phone', s.phone, 'active', s.active, 'lastLogin', s.last_login_at, 'createdAt', s.created_at,
    'passChangedAt', s.pass_changed_at,
    'lockedMin', public._rl_wait('user:' || s.username));
$$;

create or replace function public.admin_staff() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin();
  return jsonb_build_object('ok', true,
    'staff', coalesce((select jsonb_agg(public._staff_json(s) order by s.full_name) from public.staff s), '[]'::jsonb));
end $$;

-- يتحقق من بيانات موظف ويرجع رسالة الخطأ (أو null لو سليمة)
create or replace function public._staff_check(p_emp text, p_user text, p_name text, p_phone text, p_pass text, p_need_pass boolean)
returns text language sql immutable as $$
  select case
    when p_emp !~ '^[0-9]{2,8}$' then 'الرقم الوظيفي من 2 إلى 8 أرقام'
    when char_length(p_user) < 3 or char_length(p_user) > 32 then 'اسم المستخدم من 3 إلى 32 حرف'
    when p_user !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then 'اسم المستخدم: حروف إنجليزية وأرقام و . _ - فقط، ويبدأ بحرف أو رقم'
    when char_length(p_name) < 2 then 'اكتب اسم الموظف'
    when not public._phone_ok(p_phone) then 'رقم الجوال غير صحيح. اكتبه مثل 0501234567'
    when p_need_pass and p_pass = '' then 'اكتب كلمة المرور'
    when p_pass <> '' and char_length(p_pass) < 8 then 'كلمة المرور 8 أحرف على الأقل'
    when p_pass <> '' and char_length(p_pass) > 64 then 'كلمة المرور طويلة (64 حرف كحد أقصى)'
    when p_pass <> '' and (p_pass !~ '[0-9]' or p_pass !~ '[^0-9]') then 'كلمة المرور لازم فيها حروف وأرقام'
    when p_pass <> '' and position(p_user in lower(p_pass)) > 0 then 'كلمة المرور لازم ما تحتوي اسم المستخدم'
    else null end;
$$;

-- إضافة موظف (p_orig فاضي) أو تعديله (p_orig = رقمه الوظيفي الحالي)
-- p: {empNo, username, name, dept, title, phone, active, password}
-- كلمة المرور في التعديل اختيارية: فاضية = تبقى القديمة
create or replace function public.admin_save_staff(p jsonb, p_orig text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_orig  text := nullif(public._digits(p_orig), '');
  v_emp   text := public._digits(p ->> 'empNo');
  v_user  text := public._username(p ->> 'username');
  v_name  text := public._line(p ->> 'name', 80);
  v_dept  text := public._line(p ->> 'dept', 60);
  v_title text := public._line(p ->> 'title', 60);
  v_phone text := public._phone(p ->> 'phone');
  v_pass  text := coalesce(p ->> 'password', '');
  v_act   boolean := coalesce((p ->> 'active')::boolean, true);
  v_err   text;
  o       public.staff;
  s       public.staff;
begin
  perform public._require_admin();
  if v_orig is not null then
    select * into o from public.staff where emp_no = v_orig for update;
    if not found then return public._fail('الموظف غير موجود'); end if;
  end if;
  v_err := public._staff_check(v_emp, v_user, v_name, v_phone, v_pass, v_orig is null);
  if v_err is not null then return public._fail(v_err, 'INVALID'); end if;
  if exists (select 1 from public.staff where emp_no = v_emp and emp_no is distinct from v_orig) then
    return public._fail('الرقم الوظيفي ' || v_emp || ' مستخدم لموظف ثاني', 'DUP_EMP');
  end if;
  if exists (select 1 from public.staff where username = v_user and emp_no is distinct from v_orig) then
    return public._fail('اسم المستخدم ' || v_user || ' مستخدم لموظف ثاني', 'DUP_USER');
  end if;

  if v_orig is null then
    insert into public.staff (emp_no, username, full_name, dept, job_title, phone, pass_hash, active)
    values (v_emp, v_user, v_name, v_dept, v_title, v_phone, public._bcrypt(v_pass), v_act)
    returning * into s;
    perform public._log('admin', 'إضافة الموظف ' || v_name || ' (' || v_emp || ')', public._admin_email());
  else
    update public.staff set emp_no = v_emp, username = v_user, full_name = v_name, dept = v_dept, job_title = v_title,
           phone = v_phone, active = v_act,
           pass_hash = case when v_pass <> '' then public._bcrypt(v_pass) else pass_hash end,
           pass_changed_at = case when v_pass <> '' then now() else pass_changed_at end
    where emp_no = v_orig returning * into s;
    -- كلمة مرور جديدة أو جوال جديد أو إيقاف: نقفل الجلسات المفتوحة والرموز
    if v_pass <> '' or v_phone <> o.phone or not v_act or v_user <> o.username then
      delete from public.staff_sessions where emp_no = s.emp_no;
      delete from public.login_codes where emp_no = s.emp_no;
    end if;
    if v_user <> o.username then delete from public.rate_limits where key = 'user:' || o.username; end if;
    perform public._log('admin', 'تعديل بيانات ' || v_name || ' (' || v_emp || ')' ||
      case when v_pass <> '' then ' مع كلمة مرور جديدة' else '' end, public._admin_email());
  end if;
  return jsonb_build_object('ok', true, 'staff', public._staff_json(s));
end $$;

create or replace function public.admin_delete_staff(p_emp text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  perform public._require_admin();
  delete from public.staff where emp_no = public._digits(p_emp) returning * into s;
  if not found then return public._fail('الموظف غير موجود'); end if;
  delete from public.rate_limits where key = 'user:' || s.username;
  perform public._log('admin', 'حذف الموظف ' || s.full_name || ' (' || s.emp_no || ')', public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- كلمة مرور جديدة يولّدها النظام (تظهر للإدارة مرة وحدة)
create or replace function public.admin_reset_password(p_emp text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff; v_pass text := public._gen_password();
begin
  perform public._require_admin();
  update public.staff set pass_hash = public._bcrypt(v_pass), pass_changed_at = now()
  where emp_no = public._digits(p_emp) returning * into s;
  if not found then return public._fail('الموظف غير موجود'); end if;
  delete from public.staff_sessions where emp_no = s.emp_no;
  delete from public.login_codes where emp_no = s.emp_no;
  delete from public.rate_limits where key = 'user:' || s.username;
  perform public._log('admin', 'كلمة مرور جديدة للموظف ' || s.full_name || ' (' || s.emp_no || ')', public._admin_email());
  return jsonb_build_object('ok', true, 'password', v_pass, 'staff', public._staff_json(s));
end $$;

create or replace function public.admin_unlock(p_emp text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  perform public._require_admin();
  select * into s from public.staff where emp_no = public._digits(p_emp);
  if not found then return public._fail('الموظف غير موجود'); end if;
  delete from public.rate_limits where key = 'user:' || s.username;
  delete from public.login_codes where emp_no = s.emp_no;
  perform public._log('admin', 'فك إيقاف الموظف ' || s.emp_no, public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_sign_out_staff(p_emp text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._require_admin();
  delete from public.staff_sessions where emp_no = public._digits(p_emp);
  get diagnostics n = row_count;
  perform public._log('admin', 'إنهاء جلسات الموظف ' || public._digits(p_emp) || ' (' || n || ')', public._admin_email());
  return jsonb_build_object('ok', true, 'count', n);
end $$;

-- استيراد موظفين دفعة وحدة: [{empNo, name, dept, title, phone, username, password}]
-- الموظف الجديد بدون كلمة مرور ← النظام يولّد له وحدة وترجع في credentials
-- الموظف الموجود (نفس الرقم الوظيفي) تتحدث بياناته، وكلمة مروره ما تتغير إلا لو انكتبت
create or replace function public.admin_import_staff(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x jsonb; n_ok int := 0; v_line int := 0; v_err jsonb := '[]'::jsonb; v_cred jsonb := '[]'::jsonb;
  v_emp text; v_user text; v_pass text; v_gen boolean; v_res jsonb; v_exists boolean;
begin
  perform public._require_admin();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then return public._fail('البيانات غير صحيحة'); end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    v_line := v_line + 1;
    v_emp  := public._digits(x ->> 'empNo');
    v_user := public._username(x ->> 'username');
    v_pass := coalesce(x ->> 'password', '');
    select exists (select 1 from public.staff where emp_no = v_emp) into v_exists;
    v_gen := not v_exists and v_pass = '';
    if v_gen then v_pass := public._gen_password(); end if;
    v_res := public.admin_save_staff(
      jsonb_build_object('empNo', v_emp, 'username', v_user, 'name', x ->> 'name', 'dept', x ->> 'dept',
                         'title', x ->> 'title', 'phone', x ->> 'phone', 'active', true, 'password', v_pass),
      case when v_exists then v_emp else null end);
    if (v_res ->> 'ok')::boolean then
      n_ok := n_ok + 1;
      if v_gen then v_cred := v_cred || jsonb_build_object('empNo', v_emp, 'username', v_user, 'name', v_res -> 'staff' ->> 'name',
                                                           'phone', v_res -> 'staff' ->> 'phone', 'password', v_pass); end if;
    else
      v_err := v_err || jsonb_build_object('line', v_line, 'empNo', v_emp, 'message', v_res ->> 'message');
    end if;
  end loop;
  perform public._log('admin', 'استيراد ' || n_ok || ' موظف', public._admin_email());
  return jsonb_build_object('ok', true, 'count', n_ok, 'errors', v_err, 'credentials', v_cred);
end $$;

-- ---------- التقارير ----------

-- اعتماد التقرير أو إرجاعه للتعديل
create or replace function public.admin_review(p_id uuid, p_decision text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reports; v_note text := public._text(p_note, 1000);
begin
  perform public._require_admin();
  if p_decision not in ('approved', 'returned', 'pending') then return public._fail('قرار غير صحيح'); end if;
  if p_decision = 'returned' and char_length(v_note) < 3 then return public._fail('اكتب سبب الإرجاع للموظف'); end if;
  update public.reports set status = p_decision, review_note = v_note,
         reviewed_by = case when p_decision = 'pending' then '' else public._admin_email() end,
         reviewed_at = case when p_decision = 'pending' then null else now() end
  where id = p_id returning * into r;
  if not found then return public._fail('التقرير غير موجود'); end if;
  perform public._log('admin', case p_decision when 'approved' then 'اعتماد' when 'returned' then 'إرجاع' else 'إعادة للمراجعة' end
                               || ' التقرير ' || r.ref, public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- اعتماد مجموعة تقارير مرة وحدة
create or replace function public.admin_approve_many(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._require_admin();
  update public.reports set status = 'approved', reviewed_by = public._admin_email(), reviewed_at = now()
  where id = any(p_ids) and status = 'pending';
  get diagnostics n = row_count;
  perform public._log('admin', 'اعتماد ' || n || ' تقرير دفعة وحدة', public._admin_email());
  return jsonb_build_object('ok', true, 'count', n);
end $$;

create or replace function public.admin_delete_report(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reports; v_paths text[];
begin
  perform public._require_admin();
  select array_agg(path) into v_paths from public.report_files where report_id = p_id;
  delete from public.reports where id = p_id returning * into r;
  if not found then return public._fail('التقرير غير موجود'); end if;
  perform public._log('admin', 'حذف التقرير ' || r.ref || ' (' || r.full_name || ')', public._admin_email());
  return jsonb_build_object('ok', true, 'paths', coalesce(to_jsonb(v_paths), '[]'::jsonb));
end $$;

-- ---------- الإعدادات وواتساب ----------

create or replace function public.admin_settings() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin();
  return jsonb_build_object('ok', true,
    'company_name', public._cfg('company_name'), 'site_url', public._cfg('site_url'),
    'logo_url', public._cfg('logo_url'), 'daily_deadline', public._cfg('daily_deadline'),
    'wa_phone_id', public._cfg('wa_phone_id'), 'wa_template', public._cfg('wa_template'),
    'wa_lang', public._cfg('wa_lang'), 'wa_api_version', public._cfg('wa_api_version'),
    'wa_token_set', public._secret('wa_token') <> '',
    'wa_token_tail', case when public._secret('wa_token') <> '' then right(public._secret('wa_token'), 4) else '' end,
    'wa', public._wa_ready(), 'today', public._today());
end $$;

create or replace function public.admin_save_setting(p_key text, p_value text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text := public._line(p_value, 300);
begin
  perform public._require_admin();
  if p_key not in ('company_name', 'site_url', 'logo_url', 'daily_deadline', 'wa_phone_id', 'wa_template', 'wa_lang', 'wa_api_version') then
    return public._fail('إعداد غير معروف');
  end if;
  if p_key in ('site_url', 'logo_url') and v !~ '^https://[^[:space:]"<>]+$' then return public._fail('الرابط لازم يبدأ بـ https://'); end if;
  if p_key = 'daily_deadline' and v !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return public._fail('الوقت بصيغة 17:00'); end if;
  if p_key = 'company_name' and char_length(v) < 2 then return public._fail('الاسم قصير'); end if;
  if p_key = 'wa_phone_id' then
    v := public._digits(v);
    if v <> '' and v !~ '^[0-9]{5,25}$' then return public._fail('Phone number ID أرقام فقط (تلقاه في صفحة API Setup)'); end if;
  end if;
  if p_key = 'wa_template' and v !~ '^[a-z0-9_]{1,512}$' then return public._fail('اسم القالب: حروف إنجليزية صغيرة وأرقام و _ فقط'); end if;
  if p_key = 'wa_lang' and v !~ '^[a-z]{2,3}(_[A-Z]{2})?$' then return public._fail('رمز اللغة مثل ar أو en_US'); end if;
  if p_key = 'wa_api_version' and v !~ '^v[0-9]{1,2}\.[0-9]$' then return public._fail('الإصدار مثل v23.0'); end if;
  insert into public.app_config (key, value) values (p_key, v) on conflict (key) do update set value = excluded.value;
  perform public._log('admin', 'تعديل الإعداد ' || p_key, public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- توكن واتساب: يُكتب فقط، وما يرجع للمتصفح أبداً
create or replace function public.admin_save_wa_token(p_token text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare v text := btrim(coalesce(p_token, ''));
begin
  perform public._require_admin();
  if v <> '' and (v !~ '^[A-Za-z0-9_.|-]+$' or char_length(v) < 30 or char_length(v) > 1000) then
    return public._fail('التوكن غير صحيح. انسخه كامل من Meta بدون مسافات');
  end if;
  if v = '' then delete from private.secrets where key = 'wa_token';
  else insert into private.secrets (key, value) values ('wa_token', v) on conflict (key) do update set value = excluded.value;
  end if;
  perform public._log('admin', case when v = '' then 'حذف توكن واتساب' else 'تحديث توكن واتساب' end, public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- رسالة تجريبية لأي رقم (برمز عشوائي)
create or replace function public.admin_test_whatsapp(p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_phone text := public._phone(p_phone); v_id bigint;
begin
  perform public._require_admin();
  if not public._wa_ready() then return public._fail('عبّئ Phone number ID والتوكن أولاً', 'WA'); end if;
  if not public._phone_ok(v_phone) then return public._fail('رقم الجوال غير صحيح. اكتبه مثل 0501234567'); end if;
  if public._rl_hit('watest', 10, 60, 60) then return public._fail('أرسلت رسائل تجريبية كثيرة. حاول بعد ساعة', 'BLOCKED'); end if;
  v_id := public._wa_send(v_phone, public._random_code(), 'test', '');
  perform public._log('admin', 'رسالة واتساب تجريبية إلى ' || public._mask_phone(v_phone), public._admin_email());
  return jsonb_build_object('ok', true, 'id', v_id, 'phone', public._mask_phone(v_phone));
end $$;

-- آخر رسائل واتساب ورد Meta عليها (pg_net يحتفظ بالردود 6 ساعات)
create or replace function public.admin_wa_log() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := '[]'::jsonb; w record; v_status text; v_msg text; v_body jsonb;
begin
  perform public._require_admin();
  for w in
    select l.*, r.status_code, r.content, r.error_msg, r.timed_out,
           (r.id is not null) as answered
    from (select * from public.wa_log order by id desc limit 40) l
    left join net._http_response r on r.id = l.request_id
    order by l.id desc
  loop
    v_body := null; v_msg := '';
    begin v_body := w.content::jsonb; exception when others then v_body := null; end;
    if not w.answered then
      v_status := case when w.at < now() - interval '6 hours' then 'unknown' else 'pending' end;
    elsif w.status_code between 200 and 299 then
      v_status := 'sent';
    else
      v_status := 'failed';
      v_msg := coalesce(v_body -> 'error' ->> 'message', w.error_msg, case when w.timed_out then 'انتهت المهلة' else '' end,
                        'HTTP ' || w.status_code);
      if v_body -> 'error' -> 'error_data' ->> 'details' is not null then
        v_msg := v_msg || ' — ' || (v_body -> 'error' -> 'error_data' ->> 'details');
      end if;
    end if;
    v := v || jsonb_build_object('id', w.id, 'at', w.at, 'kind', w.kind, 'empNo', w.emp_no,
                                 'phone', public._mask_phone(w.phone), 'status', v_status, 'message', left(v_msg, 400));
  end loop;
  delete from public.wa_log where at < now() - interval '30 days';
  return jsonb_build_object('ok', true, 'log', v);
end $$;


-- ---------------------------------------------------------------------
-- 6. الصلاحيات
-- ---------------------------------------------------------------------

-- الإدارة تقرأ التقارير والسجل مباشرة (للفلترة والبحث). الموظفين وكل تعديل يمر من الدوال فوق
drop policy if exists "admin staff"     on public.staff;
drop policy if exists "admin reports"   on public.reports;
drop policy if exists "admin files"     on public.report_files;
drop policy if exists "admin log"       on public.audit_log;
drop policy if exists "admin admins"    on public.admins;
create policy "admin reports" on public.reports      for select to authenticated using (public.is_admin());
create policy "admin files"   on public.report_files for select to authenticated using (public.is_admin());
create policy "admin log"     on public.audit_log    for select to authenticated using (public.is_admin());
create policy "admin admins"  on public.admins       for select to authenticated using (public.is_admin());

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all tables    in schema private from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

grant select on public.reports, public.report_files, public.audit_log, public.admins to authenticated;

-- دوال الموظفين (بدون تسجيل دخول Supabase)
grant execute on function public.public_info()                          to anon, authenticated;
grant execute on function public.login_start(text, text, text)          to anon, authenticated;
grant execute on function public.login_resend(text)                     to anon, authenticated;
grant execute on function public.login_verify(text, text, text)         to anon, authenticated;
grant execute on function public.session_info(text)                     to anon, authenticated;
grant execute on function public.sign_out(text)                         to anon, authenticated;
grant execute on function public.my_reports(text)                       to anon, authenticated;
grant execute on function public.prepare_upload(text, text, bigint, text) to anon, authenticated;
grant execute on function public.save_report(text, jsonb)               to anon, authenticated;
grant execute on function public.upload_slot_ok(text)                   to anon, authenticated;
grant execute on function public.is_admin()                             to anon, authenticated;

-- دوال الإدارة (كل وحدة تتأكد من is_admin بنفسها)
grant execute on function public.admin_setup_needed()                to authenticated;
grant execute on function public.claim_admin(text)                   to authenticated;
grant execute on function public.admin_add(text)                     to authenticated;
grant execute on function public.admin_staff()                       to authenticated;
grant execute on function public.admin_save_staff(jsonb, text)       to authenticated;
grant execute on function public.admin_delete_staff(text)            to authenticated;
grant execute on function public.admin_reset_password(text)          to authenticated;
grant execute on function public.admin_unlock(text)                  to authenticated;
grant execute on function public.admin_sign_out_staff(text)          to authenticated;
grant execute on function public.admin_import_staff(jsonb)           to authenticated;
grant execute on function public.admin_review(uuid, text, text)      to authenticated;
grant execute on function public.admin_approve_many(uuid[])          to authenticated;
grant execute on function public.admin_delete_report(uuid)           to authenticated;
grant execute on function public.admin_settings()                    to authenticated;
grant execute on function public.admin_save_setting(text, text)      to authenticated;
grant execute on function public.admin_save_wa_token(text)           to authenticated;
grant execute on function public.admin_test_whatsapp(text)           to authenticated;
grant execute on function public.admin_wa_log()                      to authenticated;

-- التخزين: Bucket خاص. الرفع فقط لمسار محجوز، والقراءة والحذف للإدارة
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-files', 'report-files', false, 10485760, array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "report files upload"  on storage.objects;
drop policy if exists "report files pending" on storage.objects;
drop policy if exists "report files read"    on storage.objects;
drop policy if exists "report files delete"  on storage.objects;
create policy "report files upload"  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'report-files' and public.upload_slot_ok(name));
create policy "report files pending" on storage.objects for select to anon, authenticated
  using (bucket_id = 'report-files' and public.upload_slot_ok(name));
create policy "report files read"    on storage.objects for select to authenticated
  using (bucket_id = 'report-files' and public.is_admin());
create policy "report files delete"  on storage.objects for delete to authenticated
  using (bucket_id = 'report-files' and public.is_admin());


-- ---------------------------------------------------------------------
-- النتيجة: انسخ admin_setup_code لأول دخول للوحة الإدارة
-- ---------------------------------------------------------------------
select
  case when exists (select 1 from public.admins) then '(تم تفعيل المسؤول)' else public._cfg('admin_setup_code') end as admin_setup_code,
  public._wa_ready()                                                    as whatsapp_ready,
  (select count(*) from public.staff)                                   as staff_count,
  (select count(*) from public.reports)                                 as reports_count;
