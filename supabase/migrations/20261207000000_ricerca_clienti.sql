-- Noifla Digital Studio · Ricerca clienti in zona (pagina ricerca.html del gestionale).
--
-- La funzione `prospect-search` cerca le attività su Google Maps intorno a un punto, controlla i loro siti e salva qui
-- solo quelle che interessano:
--   nessun_sito   su Google non hanno un sito
--   solo_social   il «sito» su Google è una pagina Facebook, Instagram, Linktree…
--   sito_vecchio  il sito c'è ma è vecchio, non adatto al telefono o non funziona
-- Le attività con un sito a posto non vengono salvate.
-- Lo stato del contatto e le note le scrive l'admin dalla pagina; una nuova ricerca non le cancella mai.

create table if not exists public.prospects (
  id              uuid primary key default gen_random_uuid(),
  place_id        text not null unique,                -- id del luogo su Google Maps
  name            text not null,
  category        text,                                -- tipo di attività secondo Google (es. «Ristorante»)
  address         text,
  phone           text,
  website         text,
  maps_url        text,
  lat             double precision not null,
  lng             double precision not null,
  rating          numeric(2,1),
  reviews         integer,
  kind            text not null check (kind in ('nessun_sito', 'solo_social', 'sito_vecchio')),
  site_score      integer,                             -- punti «sito vecchio»: più sono, peggio è
  site_issues     text[] not null default '{}',        -- motivi leggibili (es. «non adatto al telefono»)
  has_social      boolean,                             -- solo per nessun_sito: null = non controllato
  status          text not null default 'da_contattare'
                  check (status in ('da_contattare', 'contattato', 'interessato_futuro', 'non_interessato', 'cliente')),
  contacted_at    timestamptz,
  follow_up_on    date,                                -- quando ricontattarlo (per «interessato in futuro»)
  notes           text not null default '' check (length(notes) <= 5000),
  search_query    text,                                -- la ricerca che l'ha trovata la prima volta
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  checked_at      timestamptz not null default now(),  -- ultimo controllo del sito
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists prospects_status_idx on public.prospects (status);
create index if not exists prospects_kind_idx   on public.prospects (kind);

drop trigger if exists prospects_touch on public.prospects;
create trigger prospects_touch before update on public.prospects for each row execute function public.touch_updated_at();

alter table public.prospects enable row level security;
drop policy if exists "admin gestisce le attività trovate" on public.prospects;
create policy "admin gestisce le attività trovate" on public.prospects
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Salva i risultati di una ricerca (array JSON di attività). Aggiorna i dati di Google e il controllo del sito,
-- ma non tocca mai stato, note, data di ricontatto e la scelta «ha i social».
create or replace function public.prospects_upsert(p_rows jsonb, p_query text default null)
returns setof public.prospects
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'p_rows deve essere un array'; end if;

  return query
  insert into public.prospects as p
    (place_id, name, category, address, phone, website, maps_url, lat, lng, rating, reviews, kind, site_score, site_issues, search_query)
  select r->>'place_id', left(r->>'name', 200), left(r->>'category', 120), left(r->>'address', 300), left(r->>'phone', 40),
         left(r->>'website', 500), left(r->>'maps_url', 500), (r->>'lat')::double precision, (r->>'lng')::double precision,
         nullif(r->>'rating', '')::numeric(2,1), nullif(r->>'reviews', '')::integer, r->>'kind',
         nullif(r->>'site_score', '')::integer,
         coalesce(array(select left(x, 200) from jsonb_array_elements_text(coalesce(r->'site_issues', '[]'::jsonb)) x), '{}'),
         left(p_query, 200)
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'place_id', '') <> '' and coalesce(r->>'name', '') <> ''
    and r->>'kind' in ('nessun_sito', 'solo_social', 'sito_vecchio')
  on conflict (place_id) do update set
    name = excluded.name, category = excluded.category, address = excluded.address, phone = excluded.phone,
    website = excluded.website, maps_url = excluded.maps_url, lat = excluded.lat, lng = excluded.lng,
    rating = excluded.rating, reviews = excluded.reviews, kind = excluded.kind,
    site_score = excluded.site_score, site_issues = excluded.site_issues,
    last_seen_at = now(), checked_at = now()
  returning p.*;
end;
$$;

revoke all on function public.prospects_upsert(jsonb, text) from public, anon;
grant execute on function public.prospects_upsert(jsonb, text) to authenticated;

-- Cambia lo stato del contatto. Ogni stato diverso da «da contattare» segna la data del primo contatto.
create or replace function public.prospect_set_status(p_id uuid, p_status text, p_follow_up date default null)
returns public.prospects
language plpgsql
security definer
set search_path = public
as $$
declare v public.prospects;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  update public.prospects set
    status = p_status,
    contacted_at = case when p_status = 'da_contattare' then null else coalesce(contacted_at, now()) end,
    follow_up_on = case when p_status = 'interessato_futuro' then p_follow_up else null end
  where id = p_id
  returning * into v;
  if v.id is null then raise exception 'attività non trovata'; end if;
  return v;
end;
$$;

revoke all on function public.prospect_set_status(uuid, text, date) from public, anon;
grant execute on function public.prospect_set_status(uuid, text, date) to authenticated;
