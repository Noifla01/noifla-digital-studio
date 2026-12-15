-- Promemoria per i clienti già consegnati e visite ai siti dei clienti.
--
-- 1) Visite: lo stesso contatore anonimo del sito Noifla (niente cookie, niente IP salvati) ora conta
--    anche i siti dei clienti. Una visita appartiene al cliente il cui «site_url» ha lo stesso dominio
--    della pagina; client_id vuoto = sito Noifla (la sezione «Visite» del gestionale resta solo sua).
--    Nuova azione «chiama»: clic su un numero di telefono del sito.
-- 2) Promemoria: «client_reminders» ricorda quali promemoria hai già fatto (messaggio dopo la consegna,
--    compleanno del sito, feste, riepilogo del mese), così non ricompaiono.

/* ---------- visite: a quale cliente appartengono ---------- */
alter table public.site_events add column if not exists client_id uuid references public.clients(id) on delete cascade;
create index if not exists site_events_client_idx on public.site_events (client_id, created_at) where client_id is not null;
alter table public.site_events drop constraint if exists site_events_kind_check;
alter table public.site_events add constraint site_events_kind_check
  check (kind in ('view', 'preventivo', 'richiesta', 'whatsapp', 'chiama'));

-- registra un evento (lo chiama solo la funzione «track»); p_client vuoto = sito Noifla
drop function if exists public.site_event_add(text, text, text, text, text);
create or replace function public.site_event_add(p_kind text, p_path text, p_source text, p_device text, p_visitor text, p_client uuid default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- freno contro gli abusi: al massimo 60 eventi al minuto per lo stesso visitatore
  if (select count(*) from public.site_events
      where visitor = p_visitor and created_at > now() - interval '1 minute') >= 60 then
    return false;
  end if;
  insert into public.site_events (kind, path, source, device, visitor, client_id)
  values (p_kind, p_path, p_source, p_device, p_visitor, p_client);
  -- pulizia ogni tanto: si tengono 26 mesi
  if random() < 0.005 then
    delete from public.site_events where created_at < now() - interval '26 months';
  end if;
  return true;
end $$;
revoke all on function public.site_event_add(text, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.site_event_add(text, text, text, text, text, uuid) to service_role;

-- il dominio di un indirizzo: «https://www.pizzeria.it/menu» → «pizzeria.it»
create or replace function public.site_host(p_url text)
returns text language sql immutable set search_path = '' as $$
  select nullif(lower(regexp_replace(regexp_replace(regexp_replace(coalesce(p_url, ''), '^[a-z][a-z0-9+.-]*://', '', 'i'), '[/:?#].*$', ''), '^www\.', '', 'i')), '');
$$;

-- il cliente (attivo) a cui appartiene un sito, dal dominio della pagina
create or replace function public.client_for_host(p_host text)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.id from public.clients c
  where c.subscription_status <> 'scaduto'
    and public.site_host(c.site_url) is not null
    and public.site_host(c.site_url) = public.site_host(p_host)
  order by c.created_at
  limit 1;
$$;
revoke all on function public.client_for_host(text) from public, anon, authenticated;
grant execute on function public.client_for_host(text) to service_role;

-- totali per cliente in un periodo (ora italiana), per i riepiloghi del mese
create or replace function public.client_visit_totals(p_from date, p_to date)
returns json language plpgsql stable security definer set search_path = '' as $$
declare t0 timestamptz; t1 timestamptz; result json;
begin
  if not public.is_admin() then raise exception 'Non autorizzato'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'Periodo non valido'; end if;
  t0 := (p_from::timestamp) at time zone 'Europe/Rome';
  t1 := ((p_to + 1)::timestamp) at time zone 'Europe/Rome';
  select coalesce(json_agg(x), '[]'::json) into result from (
    select e.client_id,
           count(distinct ((e.created_at at time zone 'Europe/Rome')::date, e.visitor)) as visitors,
           count(*) filter (where e.kind = 'view') as views,
           count(*) filter (where e.kind = 'chiama') as chiama,
           count(*) filter (where e.kind = 'whatsapp') as whatsapp
    from public.site_events e
    where e.client_id is not null and e.created_at >= t0 and e.created_at < t1
    group by e.client_id
  ) x;
  return result;
end $$;
revoke all on function public.client_visit_totals(date, date) from public, anon;
grant execute on function public.client_visit_totals(date, date) to authenticated;

-- mese per mese per un cliente (ultimi p_months mesi, quello in corso compreso), per la sua scheda
create or replace function public.client_visit_months(p_client uuid, p_months integer default 6)
returns json language plpgsql stable security definer set search_path = '' as $$
declare m0 date; t0 timestamptz; result json;
begin
  if not public.is_admin() then raise exception 'Non autorizzato'; end if;
  if p_client is null or p_months is null or p_months < 1 or p_months > 26 then raise exception 'Richiesta non valida'; end if;
  m0 := (date_trunc('month', (now() at time zone 'Europe/Rome')) - make_interval(months => p_months - 1))::date;
  t0 := (m0::timestamp) at time zone 'Europe/Rome';
  with ev as (
    select e.*, (e.created_at at time zone 'Europe/Rome')::date as day
    from public.site_events e where e.client_id = p_client and e.created_at >= t0
  ),
  months as (select generate_series(m0, (date_trunc('month', (now() at time zone 'Europe/Rome')))::date, interval '1 month')::date as m)
  select coalesce(json_agg(json_build_object(
           'month', months.m,
           'visitors', coalesce(s.visitors, 0), 'views', coalesce(s.views, 0),
           'chiama', coalesce(s.chiama, 0), 'whatsapp', coalesce(s.whatsapp, 0)) order by months.m), '[]'::json)
  into result
  from months left join (
    select date_trunc('month', day)::date as m,
           count(distinct (day, visitor)) as visitors,
           count(*) filter (where kind = 'view') as views,
           count(*) filter (where kind = 'chiama') as chiama,
           count(*) filter (where kind = 'whatsapp') as whatsapp
    from ev group by 1
  ) s on s.m = months.m;
  return result;
end $$;
revoke all on function public.client_visit_months(uuid, integer) from public, anon;
grant execute on function public.client_visit_months(uuid, integer) to authenticated;

/* ---------- la sezione «Visite» resta solo del sito Noifla ---------- */
create or replace function public.site_stats(p_from date, p_to date, p_bucket text default 'day')
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  t0 timestamptz; t1 timestamptz; p0 timestamptz; result json;
begin
  if not public.is_admin() then raise exception 'Non autorizzato'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 800 then raise exception 'Periodo non valido'; end if;
  if p_bucket not in ('day', 'month') then raise exception 'Raggruppamento non valido'; end if;
  t0 := (p_from::timestamp) at time zone 'Europe/Rome';
  t1 := ((p_to + 1)::timestamp) at time zone 'Europe/Rome';
  p0 := ((p_from - (p_to - p_from + 1))::timestamp) at time zone 'Europe/Rome';

  with ev as (
    select e.*, (e.created_at at time zone 'Europe/Rome')::date as day
    from public.site_events e where e.client_id is null and e.created_at >= t0 and e.created_at < t1
  ),
  -- un visitatore conta una volta al giorno (il codice cambia ogni giorno)
  vis as (select distinct day, visitor from ev),
  -- la provenienza di un visitatore in un giorno: la prima pagina vista che arriva da fuori
  entries as (
    select distinct on (day, visitor) day, visitor, source
    from ev where kind = 'view' and source <> 'interno'
    order by day, visitor, created_at
  ),
  prev as (
    select (e.created_at at time zone 'Europe/Rome')::date as day, e.kind, e.visitor
    from public.site_events e where e.client_id is null and e.created_at >= p0 and e.created_at < t0
  ),
  buckets as (
    select case when p_bucket = 'month' then date_trunc('month', d)::date else d::date end as b
    from generate_series(p_from, p_to, interval '1 day') d
    group by 1
  )
  select json_build_object(
    'views',      (select count(*) from ev where kind = 'view'),
    'visitors',   (select count(*) from vis),
    'preventivo', (select count(*) from ev where kind = 'preventivo'),
    'richiesta',  (select count(*) from ev where kind = 'richiesta'),
    'whatsapp',   (select count(*) from ev where kind = 'whatsapp'),
    'prev', json_build_object(
      'views',      (select count(*) from prev where kind = 'view'),
      'visitors',   (select count(*) from (select distinct day, visitor from prev) x),
      'preventivo', (select count(*) from prev where kind = 'preventivo'),
      'richiesta',  (select count(*) from prev where kind = 'richiesta'),
      'whatsapp',   (select count(*) from prev where kind = 'whatsapp')
    ),
    'series', (
      select coalesce(json_agg(json_build_object('b', b.b, 'views', coalesce(s.views, 0), 'visitors', coalesce(s.visitors, 0)) order by b.b), '[]'::json)
      from buckets b
      left join (
        select case when p_bucket = 'month' then date_trunc('month', day)::date else day end as b,
               count(*) filter (where kind = 'view') as views,
               count(distinct (day, visitor)) as visitors
        from ev group by 1
      ) s on s.b = b.b
    ),
    'pages', (
      select coalesce(json_agg(x order by x.views desc, x.path), '[]'::json) from (
        select path, count(*) as views, count(distinct (day, visitor)) as visitors
        from ev where kind = 'view' group by path order by 2 desc limit 12
      ) x
    ),
    'sources', (
      select coalesce(json_agg(x order by x.visitors desc, x.source), '[]'::json) from (
        select source, count(*) as visitors from entries group by source order by 2 desc limit 12
      ) x
    ),
    'devices', (
      select coalesce(json_agg(x order by x.visitors desc), '[]'::json) from (
        select v.device, count(*) as visitors
        from (select distinct on (day, visitor) day, visitor, device from ev order by day, visitor, created_at) v
        group by v.device
      ) x
    )
  ) into result;
  return result;
end $$;
revoke all on function public.site_stats(date, date, text) from public, anon;
grant execute on function public.site_stats(date, date, text) to authenticated;

/* ---------- promemoria già fatti ---------- */
-- key: «consegna», «compleanno-2027», «natale-2026», «pasqua-2027», «ferragosto-2027», «riepilogo-2027-01»
create table if not exists public.client_reminders (
  client_id uuid not null references public.clients(id) on delete cascade,
  key       text not null check (key ~ '^[a-z0-9-]{3,40}$'),
  done_at   timestamptz not null default now(),
  primary key (client_id, key)
);
alter table public.client_reminders enable row level security;
drop policy if exists "admin gestisce i promemoria" on public.client_reminders;
create policy "admin gestisce i promemoria" on public.client_reminders
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.client_reminders from anon;
revoke truncate, trigger, references on public.client_reminders from authenticated;
