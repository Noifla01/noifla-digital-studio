-- Noifla · gestionale più completo (dicembre 2026)
--
--   • motivo della disdetta: una riga per ogni cliente disdetto (giorno e perché)
--   • scadenze tecniche dei clienti: dominio, email, Google, hosting… con il rinnovo che si ripete
--   • esito degli appuntamenti della ricerca clienti: firmato, ci pensa, no
--   • lavori a ore pagati: il ticket «extra» si segna pagato e l'incasso entra nei pagamenti (Fatturato)

/* ---------- motivo della disdetta ---------- */
create table if not exists public.client_cancellations (
  client_id    uuid primary key references public.clients(id) on delete cascade,
  reason       text not null check (reason in ('chiusura', 'prezzo', 'concorrenza', 'non_serve', 'pagamento', 'altro')),
  note         text check (note is null or length(note) <= 500),
  cancelled_on date not null default ((now() at time zone 'Europe/Rome')::date),
  created_at   timestamptz not null default now()
);
create index if not exists client_cancellations_day_idx on public.client_cancellations (cancelled_on);
alter table public.client_cancellations enable row level security;
drop policy if exists "admin gestisce le disdette" on public.client_cancellations;
create policy "admin gestisce le disdette" on public.client_cancellations
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.client_cancellations from anon;
revoke truncate, trigger, references on public.client_cancellations from authenticated;

/* ---------- scadenze tecniche ---------- */
create table if not exists public.client_deadlines (
  id           bigint generated always as identity primary key,
  client_id    uuid not null references public.clients(id) on delete cascade,
  kind         text not null check (kind in ('dominio', 'email', 'google', 'hosting', 'certificato', 'altro')),
  label        text check (label is null or length(label) <= 120),
  due_on       date not null,
  every_months int check (every_months is null or every_months between 1 and 120),   -- «Rinnovato» la sposta avanti di tanti mesi
  note         text check (note is null or length(note) <= 500),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists client_deadlines_due_idx on public.client_deadlines (due_on);
create index if not exists client_deadlines_client_idx on public.client_deadlines (client_id, due_on);
drop trigger if exists client_deadlines_touch on public.client_deadlines;
create trigger client_deadlines_touch before update on public.client_deadlines
  for each row execute function public.touch_updated_at();
alter table public.client_deadlines enable row level security;
drop policy if exists "admin gestisce le scadenze" on public.client_deadlines;
create policy "admin gestisce le scadenze" on public.client_deadlines
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.client_deadlines from anon;
revoke truncate, trigger, references on public.client_deadlines from authenticated;

/* ---------- esito degli appuntamenti ---------- */
alter table public.appointments
  add column if not exists outcome    text check (outcome in ('firmato', 'ci_pensa', 'no')),
  add column if not exists outcome_at timestamptz;

/* ---------- lavori a ore pagati ---------- */
alter table public.tickets
  add column if not exists work_paid_at    timestamptz,
  add column if not exists work_payment_id bigint references public.payments(id) on delete set null;

-- segna pagato un ticket «extra»: importo dalle ore del registro (a quarti d'ora, minimo 15) per la tariffa oraria
create or replace function public.ticket_work_paid(p_ticket bigint, p_method text, p_paid_on date)
returns json language plpgsql security definer set search_path = '' as $$
declare
  t public.tickets; v_min int; v_bill int; v_rate numeric; v_cents int; v_pay bigint;
begin
  if not public.is_admin() then raise exception 'Non autorizzato'; end if;
  if p_method is null or p_method not in ('bonifico', 'contanti', 'stripe') then raise exception 'Metodo di pagamento non valido'; end if;
  select * into t from public.tickets where id = p_ticket for update;
  if not found then raise exception 'Ticket non trovato'; end if;
  if t.category <> 'extra_preventivo' then raise exception 'Si pagano a ore solo i ticket «Extra / preventivo»'; end if;
  if t.work_paid_at is not null then raise exception 'Questo lavoro è già segnato come pagato'; end if;
  select coalesce(sum(minutes), 0) into v_min from public.ticket_work where ticket_id = t.id;
  if v_min <= 0 then raise exception 'Nessuna ora nel registro di questo ticket'; end if;
  select hourly_rate into v_rate from public.settings where id = 1;
  v_bill  := public.billable_minutes(v_min);
  v_cents := round(v_bill * coalesce(v_rate, 20) * 100 / 60.0)::int;
  insert into public.payments (client_id, amount_cents, status, paid_at, method, months, counted, note)
  values (t.client_id, v_cents, 'pagato',
          (coalesce(p_paid_on, (now() at time zone 'Europe/Rome')::date) + time '12:00') at time zone 'Europe/Rome',
          p_method, 0, false, left('Lavoro a ore: ' || t.title, 200))
  returning id into v_pay;
  update public.tickets set work_paid_at = now(), work_payment_id = v_pay where id = t.id;
  return json_build_object('payment_id', v_pay, 'amount_cents', v_cents, 'minutes', v_bill);
end $$;

-- annulla «pagato» (segnato per sbaglio): toglie anche l'incasso
create or replace function public.ticket_work_unpaid(p_ticket bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tickets;
begin
  if not public.is_admin() then raise exception 'Non autorizzato'; end if;
  select * into t from public.tickets where id = p_ticket for update;
  if not found then raise exception 'Ticket non trovato'; end if;
  update public.tickets set work_paid_at = null, work_payment_id = null where id = t.id;
  if t.work_payment_id is not null then delete from public.payments where id = t.work_payment_id; end if;
end $$;

revoke all on function public.ticket_work_paid(bigint, text, date) from public, anon;
revoke all on function public.ticket_work_unpaid(bigint) from public, anon;
grant execute on function public.ticket_work_paid(bigint, text, date) to authenticated;
grant execute on function public.ticket_work_unpaid(bigint) to authenticated;
