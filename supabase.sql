-- =====================================================================
--  مرصد — نظام تقارير الموظفين
--  قاعدة البيانات على Supabase
--
--  طريقة التشغيل:
--    Supabase  ←  SQL Editor  ←  New query  ←  الصق الملف كامل  ←  Run
--  تقدر تشغّله أكثر من مرة بأمان؛ ما يحذف أي موظف أو تقرير موجود.
--
--  المحتوى:
--    1. الجداول
--    2. دوال مساعدة (أرقام، تواريخ، حدود المحاولات، الإيميل)
--    3. دخول الموظف: الرقم الوظيفي  ←  رمز تحقق على الإيميل  ←  جلسة
--    4. تقارير الموظف: إرسال، تعديل، مرفقات، السجل الشخصي
--    5. دوال الإدارة: المراجعة، التذكير، الترحيب، الإعدادات
--    6. الصلاحيات (RLS) والتخزين
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net   with schema extensions;


-- ---------------------------------------------------------------------
-- 1. الجداول
-- ---------------------------------------------------------------------

-- الموظفين. الرقم الوظيفي من 2 إلى 8 أرقام ويُحفظ كنص (عشان الأصفار في البداية).
create table if not exists public.staff (
  emp_no        text primary key check (emp_no ~ '^[0-9]{2,8}$'),
  full_name     text not null check (char_length(full_name) between 2 and 80),
  dept          text not null default '' check (char_length(dept) <= 60),
  job_title     text not null default '' check (char_length(job_title) <= 60),
  email         text not null default '' check (email = '' or (char_length(email) <= 120 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$')),
  active        boolean not null default true,
  failed_codes  int not null default 0,
  locked_until  timestamptz,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- رمز التحقق الحالي لكل موظف (مشفّر، ينحذف بعد الاستخدام)
create table if not exists public.staff_codes (
  emp_no       text primary key references public.staff (emp_no) on update cascade on delete cascade,
  code_hash    text not null,
  expires_at   timestamptz not null,
  attempts     int not null default 0,
  sent_at      timestamptz not null default now(),
  sent_count   int not null default 1,
  window_start timestamptz not null default now()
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
                                                kind text not null default 'security' check (kind in ('security', 'admin', 'mail')),
                                                actor text not null default '', msg text not null);
create table if not exists public.admins       (user_id uuid primary key references auth.users (id) on delete cascade,
                                                email text not null default '', created_at timestamptz not null default now());
create table if not exists public.app_config   (key text primary key, value text not null);
create table if not exists public.reminder_log (emp_no text not null, day date not null, sent_at timestamptz not null default now(),
                                                primary key (emp_no, day));

alter table public.staff          enable row level security;
alter table public.staff_codes    enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.reports        enable row level security;
alter table public.report_files   enable row level security;
alter table public.upload_slots   enable row level security;
alter table public.ref_seq        enable row level security;
alter table public.rate_limits    enable row level security;
alter table public.audit_log      enable row level security;
alter table public.admins         enable row level security;
alter table public.app_config     enable row level security;
alter table public.reminder_log   enable row level security;

-- الإعدادات الافتراضية (ما تنكتب فوق قيمة موجودة)
insert into public.app_config (key, value) values
  ('company_name',     'مرصد'),
  ('site_url',         'https://brazilianbrown91-web.github.io/reports/'),
  ('logo_url',         'https://brazilianbrown91-web.github.io/reports/assets/mark-192.png'),
  ('daily_deadline',   '17:00'),
  ('admin_email',      'brazilianbrown91@gmail.com'),
  ('admin_setup_code', upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 12))),
  ('mailer_secret',    encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;


-- ---------------------------------------------------------------------
-- 2. دوال مساعدة
-- ---------------------------------------------------------------------

create or replace function public._touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- الموظف: "آخر تعديل" يتغير مع البيانات الأساسية فقط، مو مع محاولات الدخول
create or replace function public._touch_staff() returns trigger language plpgsql as $$
begin
  if (new.emp_no, new.full_name, new.dept, new.job_title, new.email, new.active)
     is distinct from (old.emp_no, old.full_name, old.dept, old.job_title, old.email, old.active) then
    new.updated_at := now();
  end if;
  new.email := lower(btrim(new.email));
  return new;
end $$;

create or replace function public._norm_staff_insert() returns trigger language plpgsql as $$
begin new.email := lower(btrim(new.email)); return new; end $$;

drop trigger if exists staff_touch   on public.staff;
drop trigger if exists staff_norm    on public.staff;
drop trigger if exists reports_touch on public.reports;
create trigger staff_touch   before update on public.staff   for each row execute function public._touch_staff();
create trigger staff_norm    before insert on public.staff   for each row execute function public._norm_staff_insert();
create trigger reports_touch before update on public.reports for each row execute function public._touch();

-- لو تغيّر الرقم الوظيفي من لوحة الإدارة، تنتقل تقارير الموظف وتذكيراته للرقم الجديد
-- (بدونها يختفي سجله القديم ويقدر يرسل تقرير ثاني لنفس اليوم)
create or replace function public._staff_renumber() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.reports      set emp_no = new.emp_no where emp_no = old.emp_no;
  update public.reminder_log set emp_no = new.emp_no where emp_no = old.emp_no;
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

create or replace function public._today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Riyadh')::date; $$;

-- بداية الأسبوع (الأحد)
create or replace function public._week_start(d date) returns date
language sql immutable as $$ select d - extract(dow from d)::int; $$;

create or replace function public._token() returns text
language sql volatile as $$ select encode(extensions.gen_random_bytes(32), 'hex'); $$;

create or replace function public._hash(p text) returns text
language sql immutable as $$ select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex'); $$;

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

create or replace function public._log(p_kind text, p_msg text, p_actor text default '') returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (kind, actor, msg) values (p_kind, coalesce(p_actor, ''), p_msg);
$$;

create or replace function public._cfg(p_key text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_config where key = p_key), '');
$$;

create or replace function public._mask_email(p text) returns text
language sql immutable as $$
  select case when position('@' in coalesce(p, '')) < 2 then ''
              when length(split_part(p, '@', 1)) <= 3 then left(p, 1) || '***@' || split_part(p, '@', 2)
              else left(p, 2) || '***' || right(split_part(p, '@', 1), 1) || '@' || split_part(p, '@', 2) end;
$$;

create or replace function public._mailer_ready() returns boolean
language sql stable security definer set search_path = public as $$
  select public._cfg('mailer_url') ~ '^https://script\.google\.com/' and public._cfg('mailer_secret') <> '';
$$;

-- يرسل الإيميل عن طريق Mailer.gs. الطلب يطلع بعد ما تنحفظ العملية (pg_net)
create or replace function public._mail(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public._mailer_ready() or coalesce(p ->> 'to', '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' then
    return false;
  end if;
  perform net.http_post(
    url := public._cfg('mailer_url'),
    body := p || jsonb_build_object(
      'company', public._cfg('company_name'),
      'logo',    public._cfg('logo_url'),
      'site',    public._cfg('site_url'),
      'secret',  public._cfg('mailer_secret'),
      'ts',      floor(extract(epoch from now()))::bigint,
      'nonce',   encode(extensions.gen_random_bytes(8), 'hex'),
      'time',    to_char(now() at time zone 'Asia/Riyadh', 'YYYY/MM/DD HH24:MI')),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000);
  return true;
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

create or replace function public._lock_msg(t timestamptz) returns text
language sql stable as $$
  select 'الحساب موقوف مؤقتاً بسبب محاولات خاطئة. حاول بعد ' || greatest(1, ceil(extract(epoch from (t - now())) / 60))::int || ' دقيقة';
$$;


-- ---------------------------------------------------------------------
-- 3. دخول الموظف
-- ---------------------------------------------------------------------

-- الخطوة 1: الرقم الوظيفي ← رمز على الإيميل
-- لو الرقم غير مسجّل يقول للموظف بوضوح. التخمين محدود بـ 20 طلب في الساعة لكل جهاز.
create or replace function public.request_code(p_emp text, p_device text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ip   text := public._client_ip();
  v_emp  text := public._digits(p_emp);
  v_wait int;
  v_code text;
  s      public.staff;
  c      public.staff_codes;
  c_ttl  constant int := 600;   -- صلاحية الرمز: 10 دقائق
  c_gap  constant int := 60;    -- أقل فترة بين رمزين
  v_same jsonb := jsonb_build_object('ok', true, 'cooldown', 60, 'ttl', 600);
  v_to   text;
  v_adm  boolean;
begin
  if not public._mailer_ready() then
    return public._fail('خدمة الإيميل غير مفعّلة حالياً. تواصل مع الإدارة', 'MAILER');
  end if;
  if v_emp !~ '^[0-9]{2,8}$' then
    return public._fail('الرقم الوظيفي من 2 إلى 8 أرقام');
  end if;

  v_wait := greatest(public._rl_wait('ip:' || v_ip), public._rl_wait('fail:all'));
  if v_wait > 0 then
    return public._fail('طلبات كثيرة من هذا الجهاز. حاول بعد ' || v_wait || ' دقيقة', 'BLOCKED');
  end if;
  if public._rl_hit('ip:' || v_ip, 20, 60, 60) then
    perform public._log('security', 'إيقاف الجهاز ' || v_ip || ' ساعة: 20 طلب رمز خلال ساعة');
  end if;

  select * into s from public.staff where emp_no = v_emp for update;
  if not found then
    return public._fail('الرقم الوظيفي ' || v_emp || ' غير مسجّل. تأكد منه أو تواصل مع الإدارة', 'NOTFOUND');
  end if;
  if not s.active then
    return public._fail('حسابك موقوف. تواصل مع الإدارة', 'INACTIVE');
  end if;
  -- مثل نظام الفواتير: الرمز لإيميل الموظف، ولو ما له إيميل يروح لإيميل الإدارة
  v_to  := coalesce(nullif(s.email, ''), nullif(public._cfg('admin_email'), ''));
  v_adm := coalesce(s.email, '') = '';
  if s.locked_until > now() then
    return public._fail(public._lock_msg(s.locked_until), 'LOCKED');
  end if;
  if v_to is null then
    return public._fail('ما فيه إيميل مسجل لهذا الرقم. تواصل مع الإدارة لإضافته', 'NOEMAIL');
  end if;
  v_same := v_same || jsonb_build_object('to', public._mask_email(v_to), 'viaAdmin', v_adm);

  select * into c from public.staff_codes where emp_no = s.emp_no for update;
  if found and c.expires_at > now() and c.sent_at > now() - make_interval(secs => c_gap) then
    return jsonb_build_object('ok', true, 'to', public._mask_email(v_to), 'viaAdmin', v_adm,
      'cooldown', ceil(c_gap - extract(epoch from (now() - c.sent_at)))::int,
      'ttl', floor(extract(epoch from (c.expires_at - now())))::int);
  end if;
  if found and c.window_start > now() - interval '1 hour' and c.sent_count >= 6 then
    return public._fail('طلبت رموز كثيرة خلال ساعة. حاول لاحقاً', 'BLOCKED');
  end if;
  if public._rl_hit('mail:day', 400, 1440, 60) then
    perform public._log('security', 'إيقاف إرسال الرموز ساعة: وصل الحد اليومي');
    return public._fail('تم إيقاف إرسال الرموز مؤقتاً. حاول بعد ساعة', 'BLOCKED');
  end if;

  v_code := public._random_code();
  insert into public.staff_codes as t (emp_no, code_hash, expires_at, attempts, sent_at, sent_count, window_start)
  values (s.emp_no, extensions.crypt(v_code, extensions.gen_salt('bf', 8)), now() + make_interval(secs => c_ttl), 0, now(), 1, now())
  on conflict (emp_no) do update set
    code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = now(),
    sent_count   = case when t.window_start > now() - interval '1 hour' then t.sent_count + 1 else 1 end,
    window_start = case when t.window_start > now() - interval '1 hour' then t.window_start else now() end;

  perform public._mail(jsonb_build_object(
    'type', 'code', 'to', v_to, 'code', v_code, 'empNo', s.emp_no, 'name', s.full_name,
    'device', public._line(p_device, 60), 'ip', v_ip, 'ttl', c_ttl / 60));
  return v_same;
end $$;

-- الخطوة 2: التحقق من الرمز وفتح جلسة (12 ساعة)
create or replace function public.verify_code(p_emp text, p_code text, p_device text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ip   text := public._client_ip();
  v_emp  text := public._digits(p_emp);
  v_code text := public._digits(p_code);
  v_wait int;
  v_ok   boolean := false;
  v_tok  text;
  s      public.staff;
  c      public.staff_codes;
  v_has  boolean;
  v_hasc boolean;
begin
  v_wait := greatest(public._rl_wait('ip:' || v_ip), public._rl_wait('fail:all'));
  if v_wait > 0 then
    return public._fail('محاولات كثيرة من هذا الجهاز. حاول بعد ' || v_wait || ' دقيقة', 'BLOCKED');
  end if;
  if v_emp !~ '^[0-9]{2,8}$' or v_code !~ '^[0-9]{6}$' then
    return public._fail('رمز التحقق 6 أرقام');
  end if;

  select * into s from public.staff where emp_no = v_emp for update;
  v_has := found and s.active;
  if v_has and s.locked_until > now() then
    return public._fail(public._lock_msg(s.locked_until), 'LOCKED');
  end if;

  select * into c from public.staff_codes where emp_no = v_emp and expires_at > now() for update;
  v_hasc := found;
  if v_has and v_hasc then
    v_ok := c.code_hash = extensions.crypt(v_code, c.code_hash);
  else
    perform extensions.crypt(v_code, extensions.gen_salt('bf', 8));   -- نفس الوقت تقريباً في كل الحالات
  end if;

  if not v_ok then
    if v_hasc then
      if c.attempts + 1 >= 5 then delete from public.staff_codes where emp_no = v_emp;
      else update public.staff_codes set attempts = c.attempts + 1 where emp_no = v_emp; end if;
    end if;
    if v_has then
      if s.failed_codes + 1 >= 8 then
        update public.staff set failed_codes = 0, locked_until = now() + interval '20 minutes' where emp_no = s.emp_no;
        delete from public.staff_codes where emp_no = s.emp_no;
        perform public._log('security', 'إيقاف حساب ' || s.emp_no || ' لمدة 20 دقيقة بعد 8 رموز خاطئة (IP ' || v_ip || ')');
      else
        update public.staff set failed_codes = s.failed_codes + 1 where emp_no = s.emp_no;
      end if;
    end if;
    if public._rl_hit('ip:' || v_ip, 20, 60, 60) then
      perform public._log('security', 'إيقاف الجهاز ' || v_ip || ' ساعة بعد محاولات خاطئة متكررة');
    end if;
    if public._rl_hit('fail:all', 300, 10, 15) then
      perform public._log('security', 'محاولات خاطئة كثيرة على النظام كله: إيقاف الدخول 15 دقيقة');
    end if;
    return public._fail('الرمز غير صحيح أو انتهت صلاحيته', 'BADCODE');
  end if;

  delete from public.staff_codes where emp_no = s.emp_no;
  update public.staff set failed_codes = 0, locked_until = null, last_login_at = now() where emp_no = s.emp_no;
  delete from public.staff_sessions where expires_at < now();
  v_tok := public._token();
  insert into public.staff_sessions (token_hash, emp_no, device, expires_at)
  values (public._hash(v_tok), s.emp_no, public._line(p_device, 60), now() + interval '12 hours');
  return jsonb_build_object('ok', true, 'token', v_tok,
    'me', jsonb_build_object('empNo', s.emp_no, 'name', s.full_name, 'dept', s.dept, 'title', s.job_title,
                             'email', public._mask_email(s.email)));
end $$;

create or replace function public.session_info(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._session_staff(p_token);
  if s.emp_no is null then return public._fail('انتهت الجلسة. سجّل دخولك من جديد', 'SESSION'); end if;
  return jsonb_build_object('ok', true,
    'me', jsonb_build_object('empNo', s.emp_no, 'name', s.full_name, 'dept', s.dept, 'title', s.job_title,
                             'email', public._mask_email(s.email)),
    'deadline', public._cfg('daily_deadline'), 'company', public._cfg('company_name'), 'today', public._today());
end $$;

create or replace function public.sign_out(p_token text) returns jsonb
language sql security definer set search_path = public as $$
  delete from public.staff_sessions where token_hash = public._hash(p_token);
  select jsonb_build_object('ok', true);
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
-- بعدها أي مسؤول يقدر يضيف غيره من admin_add.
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

-- اعتماد التقرير أو إرجاعه للتعديل (مع إيميل للموظف عند الإرجاع)
create or replace function public.admin_review(p_id uuid, p_decision text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.reports; v_note text := public._text(p_note, 1000); v_mail text; v_sent boolean := false;
begin
  perform public._require_admin();
  if p_decision not in ('approved', 'returned', 'pending') then return public._fail('قرار غير صحيح'); end if;
  if p_decision = 'returned' and char_length(v_note) < 3 then return public._fail('اكتب سبب الإرجاع للموظف'); end if;
  update public.reports set status = p_decision, review_note = v_note,
         reviewed_by = case when p_decision = 'pending' then '' else public._admin_email() end,
         reviewed_at = case when p_decision = 'pending' then null else now() end
  where id = p_id returning * into r;
  if not found then return public._fail('التقرير غير موجود'); end if;
  if p_decision = 'returned' then
    select email into v_mail from public.staff where emp_no = r.emp_no and active;
    v_sent := public._mail(jsonb_build_object('type', 'returned', 'to', coalesce(v_mail, ''), 'empNo', r.emp_no, 'name', r.full_name,
      'ref', r.ref, 'kind', r.kind, 'period', to_char(r.period_start, 'YYYY/MM/DD'), 'note', v_note));
  end if;
  perform public._log('admin', case p_decision when 'approved' then 'اعتماد' when 'returned' then 'إرجاع' else 'إعادة للمراجعة' end
                               || ' التقرير ' || r.ref, public._admin_email());
  return jsonb_build_object('ok', true, 'emailed', v_sent);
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

-- رسالة ترحيب للموظف برقمه الوظيفي ورابط الموقع
create or replace function public.admin_send_welcome(p_emp text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.staff; v_sent boolean;
begin
  perform public._require_admin();
  select * into s from public.staff where emp_no = public._digits(p_emp);
  if not found then return public._fail('الموظف غير موجود'); end if;
  if s.email = '' then return public._fail('الموظف ما عنده إيميل'); end if;
  if not public._mailer_ready() then return public._fail('خدمة الإيميل غير مفعّلة (mailer_url)', 'MAILER'); end if;
  if public._rl_hit('welcome:' || s.emp_no, 3, 1440, 1440) then
    return public._fail('أرسلت له 3 رسائل اليوم. حاول بكرة', 'BLOCKED');
  end if;
  v_sent := public._mail(jsonb_build_object('type', 'welcome', 'to', s.email, 'empNo', s.emp_no, 'name', s.full_name,
                                           'dept', s.dept, 'title', s.job_title));
  perform public._log('mail', 'رسالة ترحيب إلى ' || s.emp_no, public._admin_email());
  return jsonb_build_object('ok', true, 'emailed', v_sent);
end $$;

-- تذكير الموظفين اللي ما أرسلوا التقرير اليومي (مرة وحدة باليوم لكل موظف)
create or replace function public.admin_remind(p_day date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_day  date := coalesce(p_day, public._today());
  s      public.staff;
  n_sent int := 0;
  n_skip int := 0;
begin
  perform public._require_admin();
  if not public._mailer_ready() then return public._fail('خدمة الإيميل غير مفعّلة (mailer_url)', 'MAILER'); end if;
  if v_day > public._today() or v_day < public._today() - 7 then return public._fail('التذكير لآخر 7 أيام فقط'); end if;
  for s in
    select st.* from public.staff st
    where st.active
      and not exists (select 1 from public.reports r where r.emp_no = st.emp_no and r.kind = 'daily' and r.period_start = v_day)
    order by st.emp_no
  loop
    if s.email = '' or exists (select 1 from public.reminder_log where emp_no = s.emp_no and day = v_day) then
      n_skip := n_skip + 1; continue;
    end if;
    insert into public.reminder_log (emp_no, day) values (s.emp_no, v_day);
    perform public._mail(jsonb_build_object('type', 'reminder', 'to', s.email, 'empNo', s.emp_no, 'name', s.full_name,
                                           'period', to_char(v_day, 'YYYY/MM/DD'), 'deadline', public._cfg('daily_deadline')));
    n_sent := n_sent + 1;
  end loop;
  perform public._log('mail', 'تذكير بتقرير ' || to_char(v_day, 'YYYY/MM/DD') || ': ' || n_sent || ' إيميل', public._admin_email());
  return jsonb_build_object('ok', true, 'sent', n_sent, 'skipped', n_skip);
end $$;

create or replace function public.admin_unlock(p_emp text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin();
  update public.staff set failed_codes = 0, locked_until = null where emp_no = public._digits(p_emp);
  delete from public.staff_codes where emp_no = public._digits(p_emp);
  perform public._log('admin', 'فك إيقاف الموظف ' || public._digits(p_emp), public._admin_email());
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

-- استيراد/تحديث موظفين دفعة وحدة: [{empNo, name, dept, title, email, active}]
create or replace function public.admin_import_staff(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; n_ok int := 0; v_err jsonb := '[]'::jsonb; v_emp text; v_line int := 0;
begin
  perform public._require_admin();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then return public._fail('البيانات غير صحيحة'); end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    v_line := v_line + 1;
    v_emp := public._digits(x ->> 'empNo');
    begin
      insert into public.staff (emp_no, full_name, dept, job_title, email, active)
      values (v_emp, public._line(x ->> 'name', 80), public._line(x ->> 'dept', 60), public._line(x ->> 'title', 60),
              lower(public._line(x ->> 'email', 120)), coalesce((x ->> 'active')::boolean, true))
      on conflict (emp_no) do update set full_name = excluded.full_name, dept = excluded.dept,
        job_title = excluded.job_title, email = excluded.email, active = excluded.active;
      n_ok := n_ok + 1;
    exception when others then
      v_err := v_err || jsonb_build_object('line', v_line, 'empNo', v_emp);
    end;
  end loop;
  perform public._log('admin', 'استيراد ' || n_ok || ' موظف', public._admin_email());
  return jsonb_build_object('ok', true, 'count', n_ok, 'errors', v_err);
end $$;

create or replace function public.admin_settings() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin();
  return jsonb_build_object('ok', true,
    'company_name', public._cfg('company_name'), 'site_url', public._cfg('site_url'),
    'logo_url', public._cfg('logo_url'), 'daily_deadline', public._cfg('daily_deadline'),
    'admin_email', public._cfg('admin_email'), 'mailer_url', public._cfg('mailer_url'),
    'mailer', public._mailer_ready(), 'today', public._today());
end $$;

create or replace function public.admin_save_setting(p_key text, p_value text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text := public._line(p_value, 300);
begin
  perform public._require_admin();
  if p_key not in ('company_name', 'site_url', 'logo_url', 'daily_deadline', 'admin_email', 'mailer_url') then
    return public._fail('إعداد غير معروف');
  end if;
  if p_key in ('site_url', 'logo_url') and v !~ '^https://[^[:space:]"<>]+$' then return public._fail('الرابط لازم يبدأ بـ https://'); end if;
  if p_key = 'mailer_url' and v <> '' and v !~ '^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$' then
    return public._fail('رابط Mailer لازم يكون رابط /exec من Apps Script');
  end if;
  if p_key = 'daily_deadline' and v !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return public._fail('الوقت بصيغة 17:00'); end if;
  if p_key = 'company_name' and char_length(v) < 2 then return public._fail('الاسم قصير'); end if;
  if p_key = 'admin_email' and v <> '' and v !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' then return public._fail('الإيميل غير صحيح'); end if;
  insert into public.app_config (key, value) values (p_key, v) on conflict (key) do update set value = excluded.value;
  perform public._log('admin', 'تعديل الإعداد ' || p_key, public._admin_email());
  return jsonb_build_object('ok', true);
end $$;

-- إيميل تجريبي للتأكد إن Mailer.gs شغال
create or replace function public.admin_test_mail() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_to text := coalesce(nullif(public._cfg('admin_email'), ''), public._admin_email());
begin
  perform public._require_admin();
  if not public._mailer_ready() then return public._fail('خدمة الإيميل غير مفعّلة (mailer_url)', 'MAILER'); end if;
  if public._rl_hit('testmail', 5, 60, 60) then return public._fail('حاول بعد ساعة', 'BLOCKED'); end if;
  perform public._mail(jsonb_build_object('type', 'test', 'to', v_to, 'name', 'الإدارة'));
  return jsonb_build_object('ok', true, 'to', v_to);
end $$;


-- ---------------------------------------------------------------------
-- 6. الصلاحيات
-- ---------------------------------------------------------------------

-- الإدارة تقرأ مباشرة (للفلترة والبحث)، وأي تعديل على التقارير يمر من الدوال فوق
drop policy if exists "admin staff"     on public.staff;
drop policy if exists "admin reports"   on public.reports;
drop policy if exists "admin files"     on public.report_files;
drop policy if exists "admin log"       on public.audit_log;
drop policy if exists "admin admins"    on public.admins;
create policy "admin staff"   on public.staff        for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin reports" on public.reports      for select to authenticated using (public.is_admin());
create policy "admin files"   on public.report_files for select to authenticated using (public.is_admin());
create policy "admin log"     on public.audit_log    for select to authenticated using (public.is_admin());
create policy "admin admins"  on public.admins       for select to authenticated using (public.is_admin());

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

grant select on public.reports, public.report_files, public.audit_log, public.admins to authenticated;
grant select, delete on public.staff to authenticated;
grant insert (emp_no, full_name, dept, job_title, email, active) on public.staff to authenticated;
grant update (emp_no, full_name, dept, job_title, email, active) on public.staff to authenticated;

-- دوال الموظفين (بدون تسجيل دخول Supabase)
grant execute on function public.request_code(text, text)              to anon, authenticated;
grant execute on function public.verify_code(text, text, text)         to anon, authenticated;
grant execute on function public.session_info(text)                    to anon, authenticated;
grant execute on function public.sign_out(text)                        to anon, authenticated;
grant execute on function public.my_reports(text)                      to anon, authenticated;
grant execute on function public.prepare_upload(text, text, bigint, text) to anon, authenticated;
grant execute on function public.save_report(text, jsonb)              to anon, authenticated;
grant execute on function public.upload_slot_ok(text)                  to anon, authenticated;
grant execute on function public.is_admin()                            to anon, authenticated;

-- دوال الإدارة (كل وحدة تتأكد من is_admin بنفسها)
grant execute on function public.admin_setup_needed()               to authenticated;
grant execute on function public.claim_admin(text)                  to authenticated;
grant execute on function public.admin_add(text)                    to authenticated;
grant execute on function public.admin_review(uuid, text, text)     to authenticated;
grant execute on function public.admin_approve_many(uuid[])         to authenticated;
grant execute on function public.admin_delete_report(uuid)          to authenticated;
grant execute on function public.admin_send_welcome(text)           to authenticated;
grant execute on function public.admin_remind(date)                 to authenticated;
grant execute on function public.admin_unlock(text)                 to authenticated;
grant execute on function public.admin_sign_out_staff(text)         to authenticated;
grant execute on function public.admin_import_staff(jsonb)          to authenticated;
grant execute on function public.admin_settings()                   to authenticated;
grant execute on function public.admin_save_setting(text, text)     to authenticated;
grant execute on function public.admin_test_mail()                  to authenticated;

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
-- النتيجة: انسخ admin_setup_code (لأول دخول للإدارة) و mailer_secret (لملف Mailer.gs)
-- ---------------------------------------------------------------------
select
  case when exists (select 1 from public.admins) then '(تم تفعيل المسؤول)' else public._cfg('admin_setup_code') end as admin_setup_code,
  public._cfg('mailer_secret')                                          as mailer_secret,
  public._mailer_ready()                                                as mailer_ready,
  (select count(*) from public.staff)                                   as staff_count,
  (select count(*) from public.reports)                                 as reports_count;
