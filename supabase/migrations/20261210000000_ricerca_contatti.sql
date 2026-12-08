-- Noifla Digital Studio · Ricerca clienti: esito delle chiamate, richiami, collegamento al cliente, sito ricontrollato.
--
--   attempts / last_outcome   esito con un tocco: «Non risponde», «Da richiamare», «Passare di persona»
--   follow_up_on              giorno in cui richiamare: ora vale anche per «Contattata» (non solo «Interessata in futuro»)
--   client_id                 la scheda del gestionale creata da questa attività («Crea cliente»)
--   site_ok_now               ricontrollata: nel frattempo ha messo un sito a posto (non va più chiamata)
-- prospects_followups() dà all'email del mattino chi va richiamato oggi.

alter table public.prospects
  add column if not exists attempts         integer not null default 0,
  add column if not exists last_outcome     text check (last_outcome in ('non_risponde', 'richiamare', 'di_persona')),
  add column if not exists last_outcome_at  timestamptz,
  add column if not exists client_id        uuid references public.clients(id) on delete set null,
  add column if not exists site_ok_now      boolean not null default false;

create index if not exists prospects_follow_up_idx on public.prospects (follow_up_on) where follow_up_on is not null;

-- Cambia lo stato del contatto. Il giorno del richiamo resta per «Contattata» e «Interessata in futuro»
-- (se ne passa uno nuovo lo sostituisce); «Da contattare», «Non interessata» e «Cliente» lo tolgono.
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
    follow_up_on = case
      when p_status in ('non_interessato', 'cliente', 'da_contattare') then null
      when p_follow_up is not null then p_follow_up
      else follow_up_on end
  where id = p_id
  returning * into v;
  if v.id is null then raise exception 'attività non trovata'; end if;
  return v;
end;
$$;

-- Esito di una chiamata o di un tentativo, con una riga in cima alle note.
--   non_risponde  +1 tentativo, resta «Da contattare»
--   richiamare    «Contattata», richiamo il giorno indicato (di solito tra 2 giorni)
--   di_persona    da visitare di persona (si vede sulla mappa)
create or replace function public.prospect_log_call(p_id uuid, p_outcome text, p_follow_up date default null)
returns public.prospects
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.prospects;
  today date := (now() at time zone 'Europe/Rome')::date;
  label text := case p_outcome when 'non_risponde' then 'Non risponde' when 'richiamare' then 'Da richiamare'
                                when 'di_persona' then 'Passare di persona' end;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  if label is null then raise exception 'esito non valido'; end if;
  update public.prospects set
    attempts = attempts + 1,
    last_outcome = p_outcome,
    last_outcome_at = now(),
    status = case when p_outcome = 'richiamare' and status = 'da_contattare' then 'contattato' else status end,
    contacted_at = case when p_outcome = 'richiamare' then coalesce(contacted_at, now()) else contacted_at end,
    follow_up_on = case when p_outcome = 'richiamare' then coalesce(p_follow_up, today + 2) else follow_up_on end,
    notes = left(to_char(today, 'DD/MM/YYYY') || ' · ' || label ||
                 case when p_outcome = 'richiamare' then ' il ' || to_char(coalesce(p_follow_up, today + 2), 'DD/MM') else '' end ||
                 case when notes = '' then '' else chr(10) || notes end, 5000)
  where id = p_id
  returning * into v;
  if v.id is null then raise exception 'attività non trovata'; end if;
  return v;
end;
$$;

revoke all on function public.prospect_log_call(uuid, text, date) from public, anon;
grant execute on function public.prospect_log_call(uuid, text, date) to authenticated;

-- «Crea cliente»: collega l'attività alla scheda appena creata e la segna come «Cliente».
create or replace function public.prospect_link_client(p_id uuid, p_client_id uuid)
returns public.prospects
language plpgsql
security definer
set search_path = public
as $$
declare v public.prospects;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  if not exists (select 1 from public.clients where id = p_client_id) then raise exception 'cliente non trovato'; end if;
  update public.prospects set client_id = p_client_id, status = 'cliente', follow_up_on = null,
    contacted_at = coalesce(contacted_at, now())
  where id = p_id
  returning * into v;
  if v.id is null then raise exception 'attività non trovata'; end if;
  return v;
end;
$$;

revoke all on function public.prospect_link_client(uuid, uuid) from public, anon;
grant execute on function public.prospect_link_client(uuid, uuid) to authenticated;

-- Per l'email del mattino: chi va richiamato oggi (o andava richiamato e non è stato fatto).
create or replace function public.prospects_followups()
returns table (name text, phone text, category text, address text, status text, follow_up_on date, notes text)
language sql
stable
security definer
set search_path = public
as $$
  select p.name, p.phone, p.category, p.address, p.status, p.follow_up_on, left(p.notes, 160)
  from public.prospects p
  where p.follow_up_on is not null
    and p.follow_up_on <= (now() at time zone 'Europe/Rome')::date
    and p.status not in ('non_interessato', 'cliente')
    and not p.site_ok_now
  order by p.follow_up_on, p.name
  limit 50;
$$;

revoke execute on function public.prospects_followups() from public, anon, authenticated;
grant execute on function public.prospects_followups() to service_role;
