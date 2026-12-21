-- Вход в конструктор: список доступа в Supabase (проект atlas,
-- uqfsxipvbccporjtsfoi). Уже применено (миграции g24_access_list и
-- g24_email_confirmed_only) — файл для истории и на случай переноса.
-- Клиент: src/auth.js. Первого администратора добавить руками:
--   insert into public.g24_access(email, name, is_admin, added_by)
--   values ('<ваша почта>', 'Владелец', true, 'setup');

create table if not exists public.g24_access (
  email      text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  name       text not null default '',
  is_admin   boolean not null default false,
  added_at   timestamptz not null default now(),
  added_by   text,
  last_seen  timestamptz
);
alter table public.g24_access enable row level security;   -- политик нет: только через функции
revoke all on public.g24_access from anon, authenticated;

-- адрес вошедшего — из auth.users и только подтверждённый (в проекте есть и
-- вход по паролю: неподтверждённая регистрация на чужой адрес не пройдёт)
create or replace function public.g24_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

create or replace function public.g24_me() returns json
language plpgsql security definer set search_path = '' as $$
declare e text := public.g24_email(); r public.g24_access;
begin
  if e is null then return json_build_object('allowed', false); end if;
  update public.g24_access set last_seen = now() where email = e returning * into r;
  if r.email is null then
    return json_build_object('allowed', false, 'email', e);
  end if;
  return json_build_object('allowed', true, 'admin', r.is_admin, 'email', r.email, 'name', r.name);
end $$;

create or replace function public.g24_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.g24_access where email = public.g24_email() and is_admin)
$$;

create or replace function public.g24_list() returns setof public.g24_access
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.g24_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select * from public.g24_access order by is_admin desc, added_at;
end $$;

create or replace function public.g24_add(p_email text, p_name text default '') returns public.g24_access
language plpgsql security definer set search_path = '' as $$
declare e text := lower(btrim(p_email)); r public.g24_access;
begin
  if not public.g24_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email' using errcode = '22023'; end if;
  insert into public.g24_access(email, name, added_by)
  values (e, coalesce(btrim(p_name), ''), public.g24_email())
  on conflict (email) do update set name = case when excluded.name <> '' then excluded.name else public.g24_access.name end
  returning * into r;
  return r;
end $$;

-- администраторов из админки не удалить (is_admin меняется только SQL)
create or replace function public.g24_remove(p_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.g24_is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.g24_access where email = lower(btrim(p_email)) and not is_admin;
  return found;
end $$;

revoke all on function public.g24_email(), public.g24_me(), public.g24_is_admin(), public.g24_list(),
  public.g24_add(text, text), public.g24_remove(text) from public, anon;
grant execute on function public.g24_email(), public.g24_me(), public.g24_is_admin(), public.g24_list(),
  public.g24_add(text, text), public.g24_remove(text) to authenticated;
