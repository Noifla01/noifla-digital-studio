-- Noifla · appuntamenti (dicembre 2026)
--
-- Calendario degli appuntamenti nella pagina Ricerca clienti: incontri con le attività trovate
-- (o con i clienti), con giorno, ora, durata, luogo e note. Solo l'admin li vede e li modifica.

create table if not exists public.appointments (
  id           bigint generated always as identity primary key,
  starts_at    timestamptz not null,
  duration_min integer not null default 30 check (duration_min between 5 and 600),
  title        text not null check (length(btrim(title)) between 1 and 200),
  prospect_id  uuid references public.prospects(id) on delete set null,   -- l'attività della ricerca, se c'è
  client_id    uuid references public.clients(id) on delete set null,     -- oppure un cliente del gestionale
  place        text check (place is null or length(place) <= 300),
  phone        text check (phone is null or length(phone) <= 40),
  notes        text not null default '' check (length(notes) <= 2000),
  done         boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists appointments_starts_idx on public.appointments (starts_at);
create index if not exists appointments_prospect_idx on public.appointments (prospect_id) where prospect_id is not null;

drop trigger if exists appointments_touch on public.appointments;
create trigger appointments_touch before update on public.appointments for each row execute function public.touch_updated_at();

alter table public.appointments enable row level security;
drop policy if exists "admin gestisce gli appuntamenti" on public.appointments;
create policy "admin gestisce gli appuntamenti" on public.appointments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.appointments from anon;
revoke truncate, trigger, references on public.appointments from authenticated;
