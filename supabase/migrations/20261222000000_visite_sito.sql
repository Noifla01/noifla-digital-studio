-- Visite del sito: contatore anonimo, senza cookie, per la sezione «Visite» del gestionale.
-- Ogni riga è una pagina vista o un'azione (preventivo aperto, richiesta inviata, clic su WhatsApp).
-- Non si salvano IP né dati personali: «visitor» è un codice che la funzione «track» ricava
-- da IP e browser con un segreto che cambia ogni giorno, quindi lo stesso visitatore
-- non si può riconoscere da un giorno all'altro. Le righe più vecchie di 26 mesi si cancellano da sole.

create table if not exists public.site_events (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind       text not null check (kind in ('view', 'preventivo', 'richiesta', 'whatsapp')),
  path       text not null check (path like '/%' and length(path) <= 120),
  source     text not null check (length(source) between 1 and 60),
  device     text not null check (device in ('telefono', 'tablet', 'computer')),
  visitor    text not null check (visitor ~ '^[0-9a-f]{16}$')
);
create index if not exists site_events_created_idx on public.site_events (created_at);
create index if not exists site_events_visitor_idx on public.site_events (visitor, created_at);

-- nessun accesso diretto: scrive solo la funzione «track» (service role), legge solo l'admin col riepilogo
alter table public.site_events enable row level security;
revoke all on public.site_events from anon, authenticated;

-- registra un evento (lo chiama solo la funzione «track»)
create or replace function public.site_event_add(p_kind text, p_path text, p_source text, p_device text, p_visitor text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- freno contro gli abusi: al massimo 60 eventi al minuto per lo stesso visitatore
  if (select count(*) from public.site_events
      where visitor = p_visitor and created_at > now() - interval '1 minute') >= 60 then
    return false;
  end if;
  insert into public.site_events (kind, path, source, device, visitor)
  values (p_kind, p_path, p_source, p_device, p_visitor);
  -- pulizia ogni tanto: si tengono 26 mesi
  if random() < 0.005 then
    delete from public.site_events where created_at < now() - interval '26 months';
  end if;
  return true;
end $$;
revoke all on function public.site_event_add(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.site_event_add(text, text, text, text, text) to service_role;

-- riepilogo per il gestionale: giorni dal p_from al p_to compresi (ora italiana).
-- p_bucket 'day' o 'month' per il grafico. Restituisce anche i totali del periodo precedente, lungo uguale.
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
    from public.site_events e where e.created_at >= t0 and e.created_at < t1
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
    from public.site_events e where e.created_at >= p0 and e.created_at < t0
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
