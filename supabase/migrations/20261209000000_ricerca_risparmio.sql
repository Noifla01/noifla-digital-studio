-- Noifla Digital Studio · Ricerca clienti a risparmio e storico delle ricerche.
--
-- La funzione `prospect-search` chiede prima a Google solo gli identificativi delle attività (gratis, senza limiti)
-- e poi i dettagli (a pagamento) solo di quelle mai viste. Per sapere quali sono già note usa:
--   - public.prospects      le attività salvate (senza sito, solo social, sito vecchio): note per sempre;
--   - public.prospect_seen  le attività scartate: qui c'è solo l'identificativo di Google e il nostro giudizio,
--                           niente nome, telefono o sito. Il giudizio scade e l'attività viene ricontrollata:
--                             sito_ok          sito a posto              -> dopo 6 mesi (il sito può invecchiare)
--                             non_controllato  il sito blocca i controlli -> dopo 30 giorni
--                             chiusa           chiusa per sempre          -> dopo 6 mesi
--                             fuori_raggio     fuori dal raggio cercato   -> dopo 30 giorni; tiene la posizione
--                                              (Google permette di conservarla al massimo 30 giorni)
-- public.prospect_searches è lo storico: zona, raggio, mestiere, chiamate e attività nuove di ogni ricerca.

create table if not exists public.prospect_seen (
  place_id    text primary key,
  kind        text not null check (kind in ('sito_ok', 'non_controllato', 'chiusa', 'fuori_raggio')),
  lat         double precision,          -- solo per fuori_raggio, cancellata dopo 30 giorni con la riga
  lng         double precision,
  checked_at  timestamptz not null default now()
);
create index if not exists prospect_seen_checked_idx on public.prospect_seen (checked_at);

alter table public.prospect_seen enable row level security;
drop policy if exists "admin legge le attività scartate" on public.prospect_seen;
create policy "admin legge le attività scartate" on public.prospect_seen
  for select to authenticated using (public.is_admin());

create table if not exists public.prospect_searches (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  zone        text,                       -- la zona come l'ha scritta Google (es. «Ravenna RA, Italia»)
  lat         double precision not null,
  lng         double precision not null,
  radius_km   integer not null,
  query       text not null,              -- il mestiere cercato
  deep        boolean not null default false,
  calls_paid  integer not null default 0, -- chiamate a pagamento (dettagli)
  calls_free  integer not null default 0, -- chiamate gratuite (solo identificativi)
  in_radius   integer not null default 0, -- attività nuove nel raggio
  saved       integer not null default 0, -- attività nuove salvate (da contattare)
  known       integer not null default 0, -- attività già note, saltate
  zone_full   boolean not null default false  -- Google non ha dato tutto (zona piena)
);
create index if not exists prospect_searches_created_idx on public.prospect_searches (created_at desc);

alter table public.prospect_searches enable row level security;
drop policy if exists "admin gestisce lo storico ricerche" on public.prospect_searches;
create policy "admin gestisce lo storico ricerche" on public.prospect_searches
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Quali di questi identificativi sono già noti per una ricerca intorno a (lat, lng) con questo raggio.
-- Toglie anche le righe scadute di prospect_seen (così le posizioni non restano più di 30 giorni).
create or replace function public.prospects_known(p_ids text[], p_lat double precision, p_lng double precision, p_radius_km double precision)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare v text[];
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;

  delete from public.prospect_seen
  where (kind in ('sito_ok', 'chiusa') and checked_at < now() - interval '6 months')
     or (kind in ('non_controllato', 'fuori_raggio') and checked_at < now() - interval '30 days');

  select coalesce(array_agg(id), '{}') into v from (
    select p.place_id as id from public.prospects p where p.place_id = any(p_ids)
    union
    select s.place_id from public.prospect_seen s
    where s.place_id = any(p_ids)
      and (s.kind <> 'fuori_raggio'
           -- fuori dal raggio di allora: resta nota solo se è fuori anche da questo
           or (s.lat is not null and 2 * 6371 * asin(sqrt(
                 power(sin(radians(s.lat - p_lat) / 2), 2) +
                 cos(radians(p_lat)) * cos(radians(s.lat)) * power(sin(radians(s.lng - p_lng) / 2), 2))) > p_radius_km))
  ) k;
  return v;
end;
$$;

revoke all on function public.prospects_known(text[], double precision, double precision, double precision) from public, anon;
grant execute on function public.prospects_known(text[], double precision, double precision, double precision) to authenticated;

-- Segna le attività scartate da una ricerca (array JSON di { place_id, kind, lat, lng }).
create or replace function public.prospects_mark_seen(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'p_rows deve essere un array'; end if;

  insert into public.prospect_seen as s (place_id, kind, lat, lng, checked_at)
  select r->>'place_id', r->>'kind',
         case when r->>'kind' = 'fuori_raggio' then nullif(r->>'lat', '')::double precision end,
         case when r->>'kind' = 'fuori_raggio' then nullif(r->>'lng', '')::double precision end,
         now()
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'place_id', '') <> '' and r->>'kind' in ('sito_ok', 'non_controllato', 'chiusa', 'fuori_raggio')
    -- un'attività salvata tra quelle da contattare non finisce mai tra le scartate
    and not exists (select 1 from public.prospects p where p.place_id = r->>'place_id')
  on conflict (place_id) do update set kind = excluded.kind, lat = excluded.lat, lng = excluded.lng, checked_at = now();
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.prospects_mark_seen(jsonb) from public, anon;
grant execute on function public.prospects_mark_seen(jsonb) to authenticated;

-- se un'attività scartata viene poi salvata (es. il sito è invecchiato), esce dalle scartate
create or replace function public.prospects_unseen() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.prospect_seen where place_id = new.place_id;
  return new;
end;
$$;
drop trigger if exists prospects_unseen on public.prospects;
create trigger prospects_unseen after insert on public.prospects for each row execute function public.prospects_unseen();
