-- Noifla · foto nei ticket (dicembre 2026)
--
-- Foto allegate alle richieste: le aggiunge il cliente dall'area clienti (per far vedere cosa cambiare)
-- e Noifla dal gestionale (per esempio il prima e dopo del lavoro).
--   • spazio privato «ticket-photos»: solo immagini (JPEG, PNG, WebP), al massimo 5 MB l'una;
--     il browser le rimpicciolisce prima dell'invio (lato lungo 1600 px), così lo spazio dura;
--   • nessuno le legge senza permesso: l'admin con il login, il cliente solo le sue, tramite la
--     funzione ticket-photos che controlla il codice del link e dà indirizzi validi un'ora;
--   • percorso dei file: <cliente>/<ticket>/<nome casuale>.jpg

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ticket-photos', 'ticket-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.ticket_photos (
  id         bigint generated always as identity primary key,
  ticket_id  bigint not null references public.tickets(id) on delete cascade,
  path       text   not null unique check (path ~ '^[0-9a-f-]{36}/[0-9]+/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  source     text   not null default 'admin' check (source in ('admin', 'cliente')),
  size_bytes int    check (size_bytes between 1 and 5242880),
  created_at timestamptz not null default now()
);
create index if not exists ticket_photos_ticket_idx on public.ticket_photos (ticket_id, created_at);
alter table public.ticket_photos enable row level security;
drop policy if exists "admin gestisce le foto dei ticket" on public.ticket_photos;
create policy "admin gestisce le foto dei ticket" on public.ticket_photos
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.ticket_photos from anon;
revoke truncate, trigger, references on public.ticket_photos from authenticated;

-- file: solo l'admin con il login (il cliente passa dalla funzione, che usa la chiave di servizio)
drop policy if exists "admin legge le foto dei ticket" on storage.objects;
drop policy if exists "admin carica le foto dei ticket" on storage.objects;
drop policy if exists "admin elimina le foto dei ticket" on storage.objects;
create policy "admin legge le foto dei ticket" on storage.objects
  for select to authenticated using (bucket_id = 'ticket-photos' and public.is_admin());
create policy "admin carica le foto dei ticket" on storage.objects
  for insert to authenticated with check (bucket_id = 'ticket-photos' and public.is_admin());
create policy "admin elimina le foto dei ticket" on storage.objects
  for delete to authenticated using (bucket_id = 'ticket-photos' and public.is_admin());
