-- Подробная админка: заявки на вход, срок доступа, устройства, журнал
-- действий, ошибки, отзывы, объявления. Применено миграцией g24_admin
-- (после g24_access.sql). Клиент: src/auth.js, src/telemetry.js, src/admin.js.
--
-- Всё по-прежнему только через функции security definer; у таблиц RLS без
-- политик. Тексты постов и фото сюда не пишутся — только факты (вход,
-- выгрузка, ошибка) и технический журнал, который человек сам приложил.

alter table public.g24_access add column if not exists expires_at timestamptz;

-- вошёл через Google, а в списке нет (или срок вышел) — заявка админу
create table if not exists public.g24_requests (
  email       text primary key,
  name        text not null default '',
  avatar      text,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  attempts    int not null default 1,
  reason      text not null default 'new' check (reason in ('new', 'expired')),
  status      text not null default 'pending' check (status in ('pending', 'denied')),
  decided_at  timestamptz,
  decided_by  text
);

create table if not exists public.g24_devices (
  email       text not null,
  id          text not null,
  session_id  uuid,
  ua          text,
  platform    text,
  build       text,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  revoked_at  timestamptz,
  primary key (email, id)
);

create table if not exists public.g24_events (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  email   text not null,
  device  text,
  type    text not null,
  data    jsonb,
  build   text
);
create index if not exists g24_events_at on public.g24_events (at);
create index if not exists g24_events_email_at on public.g24_events (email, at);

create table if not exists public.g24_errors (
  id           bigserial primary key,
  at           timestamptz not null default now(),
  last_at      timestamptz not null default now(),
  count        int not null default 1,
  email        text,
  device       text,
  build        text,
  platform     text,
  message      text,
  stack        text,
  where_       text,
  crumbs       jsonb,
  fingerprint  text,
  status       text not null default 'new' check (status in ('new', 'done'))
);
create index if not exists g24_errors_fp on public.g24_errors (email, fingerprint, last_at);

create table if not exists public.g24_feedback (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  email     text,
  kind      text not null default 'other' check (kind in ('idea', 'problem', 'other')),
  text      text not null default '',
  device    text,
  build     text,
  platform  text,
  where_    text,
  crumbs    jsonb,
  errors    jsonb,
  status    text not null default 'new' check (status in ('new', 'done'))
);

create table if not exists public.g24_news (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  kind    text not null default 'announce' check (kind in ('announce', 'update')),
  title   text not null default '',
  body    text not null default '',
  author  text,
  active  boolean not null default true
);

alter table public.g24_requests enable row level security;
alter table public.g24_devices enable row level security;
alter table public.g24_events enable row level security;
alter table public.g24_errors enable row level security;
alter table public.g24_feedback enable row level security;
alter table public.g24_news enable row level security;
revoke all on public.g24_requests, public.g24_devices, public.g24_events, public.g24_errors,
  public.g24_feedback, public.g24_news from anon, authenticated;

-- ---------------------------------------------------------------- помощники

-- адрес вошедшего: подтверждённый, и сессия ещё жива (её могли закрыть
-- из админки — «Выйти на устройстве»)
create or replace function public.g24_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and exists (select 1 from auth.sessions s
                where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and s.user_id = u.id)
$$;

-- адрес, если у него сейчас есть доступ (в списке и срок не вышел)
create or replace function public.g24_allowed_email() returns text
language sql stable security definer set search_path = '' as $$
  select a.email from public.g24_access a
  where a.email = public.g24_email() and (a.expires_at is null or a.expires_at > now())
$$;

create or replace function public.g24_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.g24_access where email = public.g24_email() and is_admin)
$$;

create or replace function public.g24_need_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.g24_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

create or replace function public.g24_tz(p_tz text) returns text
language sql stable set search_path = '' as $$
  select coalesce((select name from pg_catalog.pg_timezone_names where name = p_tz limit 1), 'UTC')
$$;

create or replace function public.g24_short(p text, n int) returns text
language sql immutable set search_path = '' as $$ select left(nullif(btrim(p), ''), n) $$;

-- ---------------------------------------------------------------- кто я

drop function if exists public.g24_me();
create or replace function public.g24_me(p_device jsonb default null) returns json
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  u auth.users;
  e text;
  r public.g24_access;
  q public.g24_requests;
  d public.g24_devices;
  dev text := public.g24_short(p_device ->> 'id', 64);
  is_new_login boolean := false;
begin
  if uid is null or sid is null or not exists (select 1 from auth.sessions where id = sid and user_id = uid) then
    return json_build_object('allowed', false, 'reason', 'signin');
  end if;
  select * into u from auth.users where id = uid;
  if u.email_confirmed_at is null then
    return json_build_object('allowed', false, 'reason', 'unconfirmed', 'email', lower(u.email));
  end if;
  e := lower(u.email);
  select * into r from public.g24_access where email = e;

  if r.email is null or (r.expires_at is not null and r.expires_at <= now()) then
    insert into public.g24_requests as x (email, name, avatar, reason)
    values (e,
            coalesce(public.g24_short(u.raw_user_meta_data ->> 'full_name', 120), public.g24_short(u.raw_user_meta_data ->> 'name', 120), ''),
            public.g24_short(u.raw_user_meta_data ->> 'avatar_url', 500),
            case when r.email is null then 'new' else 'expired' end)
    on conflict (email) do update
      set last_at = now(), attempts = x.attempts + 1,
          name = case when excluded.name <> '' then excluded.name else x.name end,
          avatar = coalesce(excluded.avatar, x.avatar),
          reason = excluded.reason
    returning * into q;
    return json_build_object('allowed', false, 'reason', case when r.email is null then 'request' else 'expired' end,
                             'status', q.status, 'email', e);
  end if;

  if dev is not null then
    select * into d from public.g24_devices where email = e and id = dev;
    is_new_login := d.id is null or d.session_id is distinct from sid;
    insert into public.g24_devices as x (email, id, session_id, ua, platform, build)
    values (e, dev, sid, public.g24_short(p_device ->> 'ua', 400), public.g24_short(p_device ->> 'platform', 80),
            public.g24_short(p_device ->> 'build', 40))
    on conflict (email, id) do update
      set session_id = excluded.session_id, ua = excluded.ua, platform = excluded.platform,
          build = excluded.build, last_seen = now(), revoked_at = null;
    if is_new_login then
      insert into public.g24_events (email, device, type, data, build)
      values (e, dev, 'login', jsonb_build_object('platform', public.g24_short(p_device ->> 'platform', 80)),
              public.g24_short(p_device ->> 'build', 40));
    end if;
  end if;

  update public.g24_access set last_seen = now() where email = e;
  return json_build_object(
    'allowed', true, 'admin', r.is_admin, 'email', r.email, 'name', r.name, 'expires_at', r.expires_at,
    'badge', case when r.is_admin then json_build_object(
      'requests', (select count(*) from public.g24_requests where status = 'pending'),
      'errors', (select count(*) from public.g24_errors where status = 'new'),
      'feedback', (select count(*) from public.g24_feedback where status = 'new')) end);
end $$;

-- ---------------------------------------------------------------- журнал

create or replace function public.g24_log(p_events jsonb, p_device text default null, p_build text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare e text := public.g24_allowed_email(); n int;
begin
  if e is null or jsonb_typeof(p_events) <> 'array' then return 0; end if;
  insert into public.g24_events (at, email, device, type, data, build)
  select greatest(least(coalesce(to_timestamp((x ->> 't')::double precision / 1000), now()), now()), now() - interval '14 days'),
         e, public.g24_short(p_device, 64), public.g24_short(x ->> 'type', 40),
         case when jsonb_typeof(x -> 'data') = 'object' and length((x -> 'data')::text) <= 2000 then x -> 'data' end,
         public.g24_short(p_build, 40)
  from (select x from jsonb_array_elements(p_events) x limit 200) s
  where public.g24_short(x ->> 'type', 40) is not null;
  get diagnostics n = row_count;
  -- журнал храним полгода
  if random() < 0.02 then
    delete from public.g24_events where at < now() - interval '180 days';
  end if;
  return n;
end $$;

-- ошибка из приложения (одинаковые за сутки — одной строкой со счётчиком)
create or replace function public.g24_error(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare e text := public.g24_allowed_email(); fp text := public.g24_short(p ->> 'fingerprint', 120); rid bigint;
begin
  if e is null then return null; end if;
  if (select count(*) from public.g24_errors where email = e and last_at > now() - interval '1 hour') > 60 then
    return null;
  end if;
  update public.g24_errors
     set count = count + greatest(1, least(coalesce((p ->> 'count')::int, 1), 1000)), last_at = now(),
         build = public.g24_short(p ->> 'build', 40), crumbs = case when jsonb_typeof(p -> 'crumbs') = 'array' then p -> 'crumbs' else crumbs end
   where email = e and fingerprint = fp and last_at > now() - interval '1 day'
  returning id into rid;
  if rid is not null then return rid; end if;
  insert into public.g24_errors (email, device, build, platform, message, stack, where_, crumbs, fingerprint, count)
  values (e, public.g24_short(p ->> 'device', 64), public.g24_short(p ->> 'build', 40), public.g24_short(p ->> 'platform', 80),
          public.g24_short(p ->> 'message', 1000), public.g24_short(p ->> 'stack', 6000), public.g24_short(p ->> 'where', 300),
          case when jsonb_typeof(p -> 'crumbs') = 'array' and length((p -> 'crumbs')::text) < 20000 then p -> 'crumbs' end,
          fp, greatest(1, least(coalesce((p ->> 'count')::int, 1), 1000)))
  returning id into rid;
  return rid;
end $$;

-- «Предложить идею / сообщить о проблеме»
create or replace function public.g24_feedback_send(p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare e text := public.g24_allowed_email(); rid bigint; k text := coalesce(p ->> 'kind', 'other');
begin
  if e is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if k not in ('idea', 'problem', 'other') then k := 'other'; end if;
  if (select count(*) from public.g24_feedback where email = e and at > now() - interval '1 hour') > 20 then
    raise exception 'too many' using errcode = '54000';
  end if;
  insert into public.g24_feedback (email, kind, text, device, build, platform, where_, crumbs, errors)
  values (e, k, coalesce(left(p ->> 'text', 5000), ''), public.g24_short(p ->> 'device', 64),
          public.g24_short(p ->> 'build', 40), public.g24_short(p ->> 'platform', 80), public.g24_short(p ->> 'where', 300),
          case when jsonb_typeof(p -> 'crumbs') = 'array' and length((p -> 'crumbs')::text) < 20000 then p -> 'crumbs' end,
          case when jsonb_typeof(p -> 'errors') = 'array' and length((p -> 'errors')::text) < 30000 then p -> 'errors' end)
  returning id into rid;
  return rid;
end $$;

-- объявления и «Что нового» для всех, у кого есть доступ
create or replace function public.g24_news_list() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.g24_allowed_email() is null then return '[]'::json; end if;
  return coalesce((select json_agg(n order by n.at desc) from (
    select id, at, kind, title, body from public.g24_news where active order by at desc limit 20) n), '[]'::json);
end $$;

-- ---------------------------------------------------------------- админка

create or replace function public.g24_heat(p_email text, p_tz text, p_days int) returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_array(d, h, n)), '[]'::json) from (
    select extract(isodow from at at time zone public.g24_tz(p_tz))::int as d,
           extract(hour from at at time zone public.g24_tz(p_tz))::int as h, count(*)::int as n
    from public.g24_events
    where type = 'active' and at > now() - make_interval(days => p_days)
      and (p_email is null or email = p_email)
    group by 1, 2) s
$$;

create or replace function public.g24_days(p_email text, p_tz text, p_days int) returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object('day', g.day::date, 'people', coalesce(s.people, 0),
                                            'active', coalesce(s.active, 0), 'exports', coalesce(s.exports, 0)) order by g.day), '[]'::json)
  from generate_series((now() at time zone public.g24_tz(p_tz))::date - (p_days - 1),
                       (now() at time zone public.g24_tz(p_tz))::date, interval '1 day') g(day)
  left join (
    select (at at time zone public.g24_tz(p_tz))::date as day,
           count(distinct email) filter (where type in ('active', 'open', 'login'))::int as people,
           count(*) filter (where type = 'active')::int as active,
           coalesce(sum(coalesce((data ->> 'slides')::int, 1)) filter (where type = 'export'), 0)::int as exports
    from public.g24_events
    where at > now() - make_interval(days => p_days + 1) and (p_email is null or email = p_email)
    group by 1) s on s.day = g.day::date
$$;

create or replace function public.g24_admin_overview(p_tz text default 'UTC') returns json
language plpgsql stable security definer set search_path = '' as $$
declare tz text := public.g24_tz(p_tz); today timestamptz;
begin
  perform public.g24_need_admin();
  today := date_trunc('day', now() at time zone tz) at time zone tz;
  return json_build_object(
    'people', (select count(*) from public.g24_access),
    'active_today', (select count(distinct email) from public.g24_events where at >= today),
    'active_7', (select count(distinct email) from public.g24_events where at > now() - interval '7 days'),
    'active_30', (select count(distinct email) from public.g24_events where at > now() - interval '30 days'),
    'exports_7', (select count(*) from public.g24_events where type = 'export' and at > now() - interval '7 days'),
    'exports_30', (select count(*) from public.g24_events where type = 'export' and at > now() - interval '30 days'),
    'slides_30', (select coalesce(sum((data ->> 'slides')::int), 0) from public.g24_events where type = 'export' and at > now() - interval '30 days'),
    'projects_30', (select count(*) from public.g24_events where type in ('project_create', 'magic') and at > now() - interval '30 days'),
    'active_min_30', (select count(*) * 5 from public.g24_events where type = 'active' and at > now() - interval '30 days'),
    'export_min', (select round((percentile_cont(0.5) within group (order by (data ->> 'age')::float8) / 60000)::numeric, 1)
                   from public.g24_events where type = 'export' and at > now() - interval '30 days'
                     and (data ->> 'age') ~ '^[0-9]+$' and (data ->> 'age')::numeric < 7 * 86400000),
    'requests', (select count(*) from public.g24_requests where status = 'pending'),
    'errors_new', (select count(*) from public.g24_errors where status = 'new'),
    'errors_7', (select coalesce(sum(count), 0) from public.g24_errors where last_at > now() - interval '7 days'),
    'feedback_new', (select count(*) from public.g24_feedback where status = 'new'),
    'heat', public.g24_heat(null, tz, 30),
    'days', public.g24_days(null, tz, 30),
    'rubrics', (select coalesce(json_agg(json_build_object('rubric', r, 'n', n) order by n desc), '[]'::json) from (
      select data ->> 'rubric' r, count(*)::int n from public.g24_events
      where type in ('export', 'project_create', 'magic') and at > now() - interval '30 days' and data ? 'rubric'
      group by 1 order by 2 desc limit 12) s),
    'top', (select coalesce(json_agg(json_build_object('email', s.email, 'name', a.name, 'min', s.min, 'exports', s.exports) order by s.min desc), '[]'::json) from (
      select email, (count(*) filter (where type = 'active') * 5)::int min, count(*) filter (where type = 'export')::int exports
      from public.g24_events where at > now() - interval '30 days' group by email order by 2 desc limit 8) s
      left join public.g24_access a on a.email = s.email));
end $$;

create or replace function public.g24_admin_people() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  return coalesce((select json_agg(x order by x.is_admin desc, x.last_seen desc nulls last, x.added_at) from (
    select a.email, a.name, a.is_admin, a.added_at, a.added_by, a.expires_at, a.last_seen,
      (select count(*) * 5 from public.g24_events e where e.email = a.email and e.type = 'active' and e.at > now() - interval '30 days')::int as active_min_30,
      (select count(*) from public.g24_events e where e.email = a.email and e.type = 'export' and e.at > now() - interval '30 days')::int as exports_30,
      (select count(*) from public.g24_events e where e.email = a.email and e.type = 'export')::int as exports_total,
      (select count(*) from public.g24_devices d where d.email = a.email and d.revoked_at is null)::int as devices,
      (select count(*) from public.g24_errors r where r.email = a.email and r.last_at > now() - interval '30 days')::int as errors_30,
      (select d.platform from public.g24_devices d where d.email = a.email order by d.last_seen desc limit 1) as platform
    from public.g24_access a) x), '[]'::json);
end $$;

create or replace function public.g24_admin_person(p_email text, p_tz text default 'UTC') returns json
language plpgsql stable security definer set search_path = '' as $$
declare e text := lower(btrim(p_email)); tz text := public.g24_tz(p_tz);
begin
  perform public.g24_need_admin();
  return json_build_object(
    'person', (select row_to_json(a) from public.g24_access a where a.email = e),
    'active_min_30', (select count(*) * 5 from public.g24_events where email = e and type = 'active' and at > now() - interval '30 days'),
    'active_min_total', (select count(*) * 5 from public.g24_events where email = e and type = 'active'),
    'exports_30', (select count(*) from public.g24_events where email = e and type = 'export' and at > now() - interval '30 days'),
    'exports_total', (select count(*) from public.g24_events where email = e and type = 'export'),
    'slides_total', (select coalesce(sum((data ->> 'slides')::int), 0) from public.g24_events where email = e and type = 'export'),
    'first_seen', (select min(at) from public.g24_events where email = e),
    'export_min', (select round((percentile_cont(0.5) within group (order by (data ->> 'age')::float8) / 60000)::numeric, 1)
                   from public.g24_events where email = e and type = 'export'
                     and (data ->> 'age') ~ '^[0-9]+$' and (data ->> 'age')::numeric < 7 * 86400000),
    'heat', public.g24_heat(e, tz, 60),
    'days', public.g24_days(e, tz, 30),
    'rubrics', (select coalesce(json_agg(json_build_object('rubric', r, 'n', n) order by n desc), '[]'::json) from (
      select data ->> 'rubric' r, count(*)::int n from public.g24_events
      where email = e and type in ('export', 'project_create', 'magic') and data ? 'rubric' group by 1 order by 2 desc limit 10) s),
    'events', (select coalesce(json_agg(json_build_object('at', at, 'type', type, 'data', data, 'device', device) order by at desc), '[]'::json) from (
      select at, type, data, device from public.g24_events where email = e and type <> 'active' order by at desc limit 200) s),
    'devices', (select coalesce(json_agg(d order by d.last_seen desc), '[]'::json) from (
      select id, platform, ua, build, first_seen, last_seen, revoked_at,
        (session_id is not null and revoked_at is null and exists (select 1 from auth.sessions s where s.id = session_id)) as live
      from public.g24_devices where email = e) d),
    'errors', (select coalesce(json_agg(r order by r.last_at desc), '[]'::json) from (
      select id, at, last_at, count, message, build, platform, status from public.g24_errors where email = e order by last_at desc limit 30) r),
    'feedback', (select coalesce(json_agg(f order by f.at desc), '[]'::json) from (
      select id, at, kind, text, status from public.g24_feedback where email = e order by at desc limit 30) f));
end $$;

drop function if exists public.g24_add(text, text);
create or replace function public.g24_add(p_email text, p_name text default '', p_expires timestamptz default null) returns public.g24_access
language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(p_email)); r public.g24_access;
begin
  perform public.g24_need_admin();
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email' using errcode = '22023'; end if;
  insert into public.g24_access(email, name, added_by, expires_at)
  values (e, coalesce(btrim(p_name), ''), public.g24_email(), p_expires)
  on conflict (email) do update
    set name = case when excluded.name <> '' then excluded.name else public.g24_access.name end,
        expires_at = case when public.g24_access.is_admin then null else excluded.expires_at end
  returning * into r;
  delete from public.g24_requests where email = e;
  return r;
end $$;

create or replace function public.g24_admin_update(p_email text, p_name text, p_expires timestamptz, p_set_expires boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  update public.g24_access
     set name = coalesce(btrim(p_name), name),
         expires_at = case when p_set_expires and not is_admin then p_expires else expires_at end
   where email = lower(btrim(p_email));
  return found;
end $$;

-- убрать из списка — и сразу закрыть его сессии в конструкторе
create or replace function public.g24_remove(p_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(p_email));
begin
  perform public.g24_need_admin();
  delete from public.g24_access where email = e and not is_admin;
  if not found then return false; end if;
  delete from auth.sessions where id in (select session_id from public.g24_devices where email = e and session_id is not null);
  update public.g24_devices set revoked_at = now() where email = e and revoked_at is null;
  delete from public.g24_requests where email = e;
  return true;
end $$;

create or replace function public.g24_admin_requests() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  return coalesce((select json_agg(r order by r.status, r.last_at desc) from public.g24_requests r), '[]'::json);
end $$;

create or replace function public.g24_admin_decide(p_email text, p_approve boolean, p_name text default '', p_expires timestamptz default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(p_email)); q public.g24_requests;
begin
  perform public.g24_need_admin();
  select * into q from public.g24_requests where email = e;
  if p_approve then
    insert into public.g24_access(email, name, added_by, expires_at)
    values (e, coalesce(nullif(btrim(p_name), ''), q.name, ''), public.g24_email(), p_expires)
    on conflict (email) do update set expires_at = case when public.g24_access.is_admin then null else excluded.expires_at end,
      name = case when excluded.name <> '' then excluded.name else public.g24_access.name end;
    delete from public.g24_requests where email = e;
  else
    update public.g24_requests set status = 'denied', decided_at = now(), decided_by = public.g24_email() where email = e;
  end if;
  return true;
end $$;

create or replace function public.g24_admin_request_delete(p_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  delete from public.g24_requests where email = lower(btrim(p_email));
  return found;
end $$;

create or replace function public.g24_admin_revoke_device(p_email text, p_device text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare d public.g24_devices;
begin
  perform public.g24_need_admin();
  select * into d from public.g24_devices where email = lower(btrim(p_email)) and id = p_device;
  if d.id is null then return false; end if;
  if d.session_id is not null then delete from auth.sessions where id = d.session_id; end if;
  update public.g24_devices set revoked_at = now() where email = d.email and id = d.id;
  return true;
end $$;

create or replace function public.g24_admin_errors(p_status text default null) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  return coalesce((select json_agg(r order by r.last_at desc) from (
    select x.*, a.name from public.g24_errors x left join public.g24_access a on a.email = x.email
    where p_status is null or x.status = p_status order by x.last_at desc limit 300) r), '[]'::json);
end $$;

create or replace function public.g24_admin_feedback(p_status text default null) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  return coalesce((select json_agg(r order by r.at desc) from (
    select x.*, a.name from public.g24_feedback x left join public.g24_access a on a.email = x.email
    where p_status is null or x.status = p_status order by x.at desc limit 300) r), '[]'::json);
end $$;

create or replace function public.g24_admin_set_status(p_what text, p_id bigint, p_status text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  if p_status not in ('new', 'done') then raise exception 'bad status' using errcode = '22023'; end if;
  if p_what = 'error' then update public.g24_errors set status = p_status where id = p_id;
  elsif p_what = 'feedback' then update public.g24_feedback set status = p_status where id = p_id;
  else raise exception 'bad kind' using errcode = '22023'; end if;
  return found;
end $$;

create or replace function public.g24_admin_news() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  return coalesce((select json_agg(n order by n.at desc) from public.g24_news n), '[]'::json);
end $$;

create or replace function public.g24_admin_news_save(p_id bigint, p_kind text, p_title text, p_body text, p_active boolean default true) returns bigint
language plpgsql security definer set search_path = '' as $$
declare rid bigint;
begin
  perform public.g24_need_admin();
  if p_kind not in ('announce', 'update') then raise exception 'bad kind' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.g24_news (kind, title, body, author, active)
    values (p_kind, left(coalesce(p_title, ''), 200), left(coalesce(p_body, ''), 5000), public.g24_email(), coalesce(p_active, true))
    returning id into rid;
  else
    update public.g24_news set kind = p_kind, title = left(coalesce(p_title, ''), 200), body = left(coalesce(p_body, ''), 5000),
      active = coalesce(p_active, active) where id = p_id returning id into rid;
  end if;
  return rid;
end $$;

create or replace function public.g24_admin_news_delete(p_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  delete from public.g24_news where id = p_id;
  return found;
end $$;

-- «Версии и загрузка»: у кого какая сборка, что не загрузилось
create or replace function public.g24_admin_health() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.g24_need_admin();
  return json_build_object(
    'devices', (select coalesce(json_agg(d order by d.last_seen desc), '[]'::json) from (
      select d.email, a.name, d.id, d.platform, d.build, d.last_seen from public.g24_devices d
      left join public.g24_access a on a.email = d.email
      where d.revoked_at is null and d.last_seen > now() - interval '30 days') d),
    'loads', (select coalesce(json_agg(l order by l.n desc), '[]'::json) from (
      select coalesce(data ->> 'what', '?') what, count(*)::int n, count(distinct email)::int people, max(at) last_at,
             (array_agg(data ->> 'msg' order by at desc))[1] msg
      from public.g24_events where type = 'load_error' and at > now() - interval '14 days' group by 1) l),
    'errors_by_build', (select coalesce(json_agg(b order by b.n desc), '[]'::json) from (
      select coalesce(build, '?') build, sum(count)::int n from public.g24_errors
      where last_at > now() - interval '30 days' group by 1) b));
end $$;

-- ---------------------------------------------------------------- права

-- внутренние помощники вызываются только из функций ниже (security
-- definer) — напрямую их звать нельзя; наружу — только список api
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'g24\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'g24_me', 'g24_log', 'g24_error', 'g24_feedback_send', 'g24_news_list', 'g24_list',
             'g24_add', 'g24_remove', 'g24_admin_overview', 'g24_admin_people', 'g24_admin_person',
             'g24_admin_update', 'g24_admin_requests', 'g24_admin_decide', 'g24_admin_request_delete',
             'g24_admin_revoke_device', 'g24_admin_errors', 'g24_admin_feedback', 'g24_admin_set_status',
             'g24_admin_news', 'g24_admin_news_save', 'g24_admin_news_delete', 'g24_admin_health')
  loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
