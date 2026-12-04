-- =====================================================================
-- Noifla Digital Studio · gestionale (passo 10: incasso con bonifico periodico)
-- Da eseguire dopo 20261127000000_pacchetto_annuale.sql.
--
-- Nel primo anno niente Stripe: i clienti pagano con un bonifico periodico impostato
-- nella loro banca. L'admin segna nel gestionale i bonifici arrivati.
--
-- L'idea è una sola: per ogni cliente si contano i CANONI COPERTI a partire dal primo
-- giorno di servizio (billing_anchor). «Coperto fino al» = inizio + canoni coperti − 1 giorno.
--   · bonifico del canone       → +1 canone coperto (o più, se paga più mesi insieme)
--   · mese gratis Porta un amico → +1 canone coperto, senza incasso
--   · pacchetto annuale          → +14 canoni coperti con un solo bonifico
-- Se un cliente paga anche il mese che doveva saltare, il bonifico copre il mese dopo:
-- il credito non si perde.
--
-- Le funzioni Stripe delle migrazioni precedenti restano, ma non vengono usate.
-- =====================================================================

-- ---------- impostazioni ----------
alter table public.settings
  add column billing_period         interval not null default interval '1 month'
                                    check (billing_period >= interval '1 day'),            -- durata di un canone
  add column remind_after_days      int not null default 3  check (remind_after_days >= 1),  -- promemoria gentile
  add column warn_after_days        int not null default 10 check (warn_after_days >= 1),    -- secondo avviso
  add column suspend_after_days     int not null default 15 check (suspend_after_days >= 1), -- sito da sospendere
  add column close_after_days       int not null default 30 check (close_after_days >= 1),   -- contratto da chiudere
  add column package_notice_days    int not null default 30 check (package_notice_days >= 1);-- avviso fine pacchetto

-- ---------- clienti ----------
alter table public.clients
  add column client_no        int generated always as identity,   -- numero cliente, usato nella causale
  add column billing_anchor   date,                                -- primo giorno di servizio pagato
  add column covered_periods  int not null default 0 check (covered_periods >= 0); -- canoni coperti dall'inizio
create unique index clients_client_no_idx on public.clients (client_no);

-- causale da scrivere nel bonifico: NOIFLA 007
create or replace function public.payment_ref(p_no int)
returns text language sql immutable set search_path = '' as $$
  select 'NOIFLA ' || lpad(p_no::text, 3, '0');
$$;

-- ---------- calcoli sulle date ----------
-- fine della copertura: inizio + n canoni − 1 giorno (sempre dall'inizio, così il giorno non slitta)
create or replace function public.bank_paid_until(p_anchor date, p_periods int, p_period interval)
returns date language sql immutable set search_path = '' as $$
  select case when p_anchor is null then null else (p_anchor + p_periods * p_period)::date - 1 end;
$$;

-- quanti canoni sono iniziati fino al giorno p_on compreso (0 se il servizio non è ancora partito)
create or replace function public.bank_periods_started(p_anchor date, p_on date, p_period interval)
returns int language plpgsql immutable set search_path = '' as $$
declare k int := 0;
begin
  if p_anchor is null or p_on < p_anchor then return 0; end if;
  while (p_anchor + (k + 1) * p_period)::date <= p_on loop k := k + 1; end loop;
  return k + 1;
end $$;

-- primo giorno del canone in corso
create or replace function public.bank_period_start(p_anchor date, p_on date, p_period interval)
returns date language sql immutable set search_path = '' as $$
  select case when public.bank_periods_started(p_anchor, p_on, p_period) = 0 then null
              else (p_anchor + (public.bank_periods_started(p_anchor, p_on, p_period) - 1) * p_period)::date end;
$$;

-- oggi, nel fuso orario delle impostazioni
create or replace function public.bank_today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone (select timezone from public.settings where id = 1))::date;
$$;

-- ---------- pagamenti ----------
alter table public.payments alter column stripe_invoice_id drop not null;
alter table public.payments
  add column method       text not null default 'stripe' check (method in ('stripe', 'bonifico', 'omaggio')),
  add column months       int  not null default 0 check (months >= 0),   -- canoni coperti da questo movimento
  add column covers_from  date,
  add column covers_to    date,
  add column note         text,
  add column referral_reward_id bigint unique references public.referral_rewards (id) on delete set null;

-- pacchetto: da quale canone parte (canoni già coperti quando è stato pagato)
alter table public.annual_packages add column start_period int;

-- ---------- registro interno di un movimento (usato dalle funzioni qui sotto) ----------
create or replace function public.bank_add_cover(
  p_client uuid, p_method text, p_amount_cents int, p_months int, p_received_on date,
  p_counted boolean, p_note text, p_package bigint default null, p_reward bigint default null)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  c public.clients;
  v public.payments;
  v_from date;
  v_to date;
begin
  select * into s from public.settings where id = 1;
  select * into c from public.clients where id = p_client for update;
  if c.billing_anchor is null then raise exception 'manca il primo giorno di servizio' using errcode = 'P0001'; end if;
  v_from := public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) + 1;
  v_to   := public.bank_paid_until(c.billing_anchor, c.covered_periods + p_months, s.billing_period);

  insert into public.payments (client_id, method, amount_cents, currency, status, paid_at, months, counted,
                               covers_from, covers_to, period_start, period_end, note, annual_package_id, referral_reward_id)
  values (p_client, p_method, p_amount_cents, 'eur', 'pagato',
          (p_received_on + time '12:00') at time zone s.timezone,
          p_months, p_counted,
          case when p_months > 0 then v_from end, case when p_months > 0 then v_to end,
          case when p_months > 0 then (v_from::timestamp at time zone s.timezone) end,
          case when p_months > 0 then ((v_to + 1)::timestamp at time zone s.timezone) end,
          nullif(trim(coalesce(p_note, '')), ''), p_package, p_reward)
  returning * into v;

  update public.clients set covered_periods = covered_periods + p_months where id = p_client;
  return v;
end $$;

-- ---------- mesi gratis «Porta un amico»: diventano canoni coperti ----------
create or replace function public.bank_apply_rewards()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select rr.id, rr.beneficiary_id, rr.kind
      from public.referral_rewards rr
      join public.clients c on c.id = rr.beneficiary_id
     where rr.status = 'da_applicare' and rr.kind in ('mese_amico', 'mese_presentatore')
       and c.billing_anchor is not null and c.subscription_status <> 'scaduto'
     order by rr.id
     for update of rr
  loop
    perform public.bank_add_cover(r.beneficiary_id, 'omaggio', 0, 1, public.bank_today(), false,
      case r.kind when 'mese_amico' then 'Mese gratis di benvenuto (Porta un amico)'
                  else 'Mese gratis per un amico presentato' end, null, r.id);
    update public.referral_rewards set status = 'applicato' where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- lavoro di ogni giorno (gestionale aperto o email del mattino) ----------
-- 1. conta come mensilità pagate i mesi dei pacchetti annuali via via che iniziano;
-- 2. chiude i pacchetti finiti;
-- 3. accredita i mesi gratis in attesa;
-- 4. stato del cliente: «In rinnovo» se il bonifico è in ritardo, di nuovo «Attivo» quando è coperto.
create or replace function public.bank_tick()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  v_today date := public.bank_today();
  p record;
  v_used int;
  v_count int;
  v_end date;
  v_pkg int := 0;
  v_rewards int;
  v_late int;
  v_back int;
begin
  select * into s from public.settings where id = 1;

  for p in
    select ap.*, c.billing_anchor
      from public.annual_packages ap
      join public.clients c on c.id = ap.client_id
     where ap.status = 'attivo' and ap.start_period is not null and c.billing_anchor is not null
     for update of ap
  loop
    v_used  := least(greatest(public.bank_periods_started(p.billing_anchor, v_today, s.billing_period) - p.start_period, 0),
                     p.paid_months + p.gift_months);
    v_count := least(v_used, p.paid_months);
    v_end   := public.bank_paid_until(p.billing_anchor, p.start_period + p.paid_months + p.gift_months, s.billing_period);
    if v_count > p.months_counted then
      update public.clients set paid_months_count = paid_months_count + (v_count - p.months_counted) where id = p.client_id;
    end if;
    if v_used <> p.months_used or v_count > p.months_counted or v_today > v_end then
      update public.annual_packages set
        months_used    = v_used,
        months_counted = greatest(months_counted, v_count),
        status         = case when v_today > v_end then 'concluso' else status end,
        closed_at      = case when v_today > v_end then now() else closed_at end
       where id = p.id;
      v_pkg := v_pkg + 1;
    end if;
  end loop;

  v_rewards := public.bank_apply_rewards();

  update public.clients c set subscription_status = 'in_rinnovo'
   where c.billing_anchor is not null and c.subscription_status = 'attivo'
     and v_today - public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) >= s.remind_after_days;
  get diagnostics v_late = row_count;

  update public.clients c set subscription_status = 'attivo'
   where c.billing_anchor is not null and c.subscription_status = 'in_rinnovo'
     and public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) >= v_today;
  get diagnostics v_back = row_count;

  return json_build_object('pacchetti', v_pkg, 'mesi_gratis', v_rewards, 'in_ritardo', v_late, 'tornati_attivi', v_back);
end $$;

-- versione per il gestionale: solo admin
create or replace function public.admin_bank_tick()
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  return public.bank_tick();
end $$;

-- ---------- funzioni per il gestionale (solo admin) ----------
-- registra un bonifico ricevuto.
--   p_months: canoni coperti (di solito 1; 0 per un incasso che non è un canone, es. un extra)
--   p_starts_on: primo giorno di servizio, solo per il primo bonifico (se vuoto: il giorno del bonifico)
create or replace function public.record_transfer(
  p_client_id uuid, p_amount numeric, p_received_on date, p_months int default 1,
  p_starts_on date default null, p_note text default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  c public.clients;
  v public.payments;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into s from public.settings where id = 1;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Importo non valido.' using errcode = 'P0001'; end if;
  if p_months is null or p_months < 0 or p_months > 24 then raise exception 'I canoni coperti vanno da 0 a 24.' using errcode = 'P0001'; end if;
  if p_received_on is null or p_received_on > public.bank_today() + 1 then
    raise exception 'Data del bonifico non valida.' using errcode = 'P0001';
  end if;

  if c.billing_anchor is null then
    update public.clients set billing_anchor = coalesce(p_starts_on, p_received_on),
           contract_start_date = coalesce(contract_start_date, p_starts_on, p_received_on)
     where id = p_client_id;
  end if;

  v := public.bank_add_cover(p_client_id, 'bonifico', round(p_amount * 100)::int, p_months, p_received_on, p_months > 0, p_note);

  update public.clients set
    paid_months_count   = paid_months_count + p_months,          -- fa scattare anche i premi «Porta un amico»
    last_payment_status = 'pagato',
    last_payment_at     = greatest(coalesce(last_payment_at, v.paid_at), v.paid_at),
    subscription_status = case when subscription_status = 'scaduto' then subscription_status else 'attivo' end
  where id = p_client_id;

  perform public.bank_tick();
  select * into c from public.clients where id = p_client_id;
  return json_build_object('paid_until', public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period),
                           'payment_id', v.id);
end $$;

-- annulla un bonifico segnato per errore (solo l'ultimo movimento del cliente, così le date restano giuste)
create or replace function public.undo_transfer(p_payment_id bigint)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  v public.payments;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into s from public.settings where id = 1;
  select * into v from public.payments where id = p_payment_id for update;
  if not found or v.method <> 'bonifico' then raise exception 'Si possono annullare solo i bonifici.' using errcode = 'P0001'; end if;
  if v.annual_package_id is not null then
    raise exception 'Il bonifico di un pacchetto si annulla chiudendo il pacchetto.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payments x where x.client_id = v.client_id and x.id > v.id and x.method <> 'stripe') then
    raise exception 'Puoi annullare solo l''ultimo movimento del cliente.' using errcode = 'P0001';
  end if;
  perform 1 from public.clients where id = v.client_id for update;
  update public.clients set
    covered_periods   = greatest(covered_periods - v.months, 0),
    paid_months_count = greatest(paid_months_count - case when v.counted then v.months else 0 end, 0)
  where id = v.client_id;
  delete from public.payments where id = v.id;
  -- era l'unico canone: il servizio non è mai partito, si torna a «nessun bonifico»
  update public.clients set billing_anchor = null,
         subscription_status = case when subscription_status = 'in_rinnovo' then 'attivo' else subscription_status end
   where id = v.client_id and covered_periods = 0;
  insert into public.client_notes (client_id, kind, body)
  values (v.client_id, 'altro', format('Annullato il bonifico da %s€ del %s segnato per errore.',
          to_char(v.amount_cents / 100.0, 'FM999990.00'), to_char((v.paid_at at time zone s.timezone)::date, 'DD/MM/YYYY')));
  perform public.bank_tick();
  return json_build_object('ok', true);
end $$;

-- pacchetto annuale pagato con un solo bonifico: copre 12 + 2 canoni
create or replace function public.record_package_transfer(
  p_client_id uuid, p_amount numeric, p_received_on date, p_starts_on date default null, p_note text default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  c public.clients;
  v_rate int;
  v_pkg public.annual_packages;
  v public.payments;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into s from public.settings where id = 1;
  if not s.package_enabled then raise exception 'Il pacchetto annuale è disattivato nelle impostazioni.' using errcode = 'P0001'; end if;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if c.subscription_status = 'scaduto' then
    raise exception 'L''abbonamento è scaduto: riattivalo prima di registrare il pacchetto.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.annual_packages where client_id = p_client_id and status in ('in_attesa', 'pagato', 'attivo')) then
    raise exception 'Il cliente ha già un pacchetto annuale aperto.' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Importo non valido.' using errcode = 'P0001'; end if;
  if p_received_on is null or p_received_on > public.bank_today() + 1 then
    raise exception 'Data del bonifico non valida.' using errcode = 'P0001';
  end if;

  v_rate := round(coalesce(c.monthly_rate, case c.plan when 'piano_completo' then s.rate_completo else s.rate_base end) * 100)::int;
  if c.billing_anchor is null then
    update public.clients set billing_anchor = coalesce(p_starts_on, p_received_on),
           contract_start_date = coalesce(contract_start_date, p_starts_on, p_received_on)
     where id = p_client_id;
    select * into c from public.clients where id = p_client_id;
  end if;

  insert into public.annual_packages (client_id, status, plan, monthly_rate_cents, paid_months, gift_months, amount_cents,
                                      credit_cents, paid_at, credited_at, start_period, note)
  values (c.id, 'attivo', c.plan, v_rate, s.package_paid_months, s.package_gift_months, round(p_amount * 100)::int,
          v_rate * (s.package_paid_months + s.package_gift_months),
          (p_received_on + time '12:00') at time zone s.timezone, now(), c.covered_periods,
          nullif(trim(coalesce(p_note, '')), ''))
  returning * into v_pkg;

  v := public.bank_add_cover(c.id, 'bonifico', round(p_amount * 100)::int, s.package_paid_months + s.package_gift_months,
                             p_received_on, false, 'Pacchetto annuale ' || s.package_paid_months || ' + ' || s.package_gift_months,
                             v_pkg.id);

  update public.clients set
    last_payment_status = 'pagato',
    last_payment_at     = greatest(coalesce(last_payment_at, v.paid_at), v.paid_at),
    subscription_status = 'attivo'
  where id = c.id;

  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', format('Pacchetto annuale pagato con bonifico: %s€ per %s canoni (%s in regalo), dal %s al %s.',
          to_char(p_amount, 'FM999990.00'), s.package_paid_months + s.package_gift_months, s.package_gift_months,
          to_char(v.covers_from, 'DD/MM/YYYY'), to_char(v.covers_to, 'DD/MM/YYYY')));

  perform public.bank_tick();    -- il primo mese, se è già iniziato, conta subito come mensilità
  return json_build_object('package_id', v_pkg.id, 'covers_from', v.covers_from, 'covers_to', v.covers_to);
end $$;

-- chiude un pacchetto prima della fine: toglie i canoni non ancora iniziati
create or replace function public.package_cancel(p_id bigint, p_note text)
returns public.package_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  v public.annual_packages;
  c public.clients;
  v_used int;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  perform public.bank_tick();
  select * into s from public.settings where id = 1;
  select * into v from public.annual_packages where id = p_id for update;
  if not found then raise exception 'pacchetto non trovato' using errcode = 'P0001'; end if;
  if v.status in ('concluso', 'annullato') then return v.status; end if;
  select * into c from public.clients where id = v.client_id for update;

  if v.start_period is not null and c.billing_anchor is not null then
    v_used := least(greatest(public.bank_periods_started(c.billing_anchor, public.bank_today(), s.billing_period) - v.start_period, 0),
                    v.paid_months + v.gift_months);
    update public.clients set covered_periods = greatest(covered_periods - (v.paid_months + v.gift_months - v_used), 0)
     where id = c.id;
  end if;

  update public.annual_packages set status = 'annullato', closed_at = now(),
         note = nullif(concat_ws('. ', note, nullif(trim(coalesce(p_note, '')), '')), '')
   where id = p_id;
  if v.status <> 'in_attesa' then
    insert into public.client_notes (client_id, kind, body)
    values (v.client_id, 'accordo', 'Pacchetto annuale chiuso prima della fine dopo ' || v.months_used || ' mesi su '
            || (v.paid_months + v.gift_months) || '.' || coalesce(' ' || nullif(trim(coalesce(p_note, '')), ''), ''));
  end if;
  return 'annullato';
end $$;

-- applica subito i mesi gratis in attesa (di solito partono da soli)
create or replace function public.apply_free_month(p_reward_id bigint)
returns int
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  if not exists (select 1 from public.referral_rewards rr join public.clients c on c.id = rr.beneficiary_id
                  where rr.id = p_reward_id and rr.status = 'da_applicare' and c.billing_anchor is not null) then
    raise exception 'Il premio è già applicato, oppure il cliente non ha ancora pagato il primo canone.' using errcode = 'P0001';
  end if;
  return public.bank_apply_rewards();
end $$;

-- ---------- «Porta un amico»: niente più targhetta, solo i mesi gratis ----------
create or replace function public.referral_create_rewards(p_friend uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  f public.clients;
  r public.clients;
  v_year int;
  n int := 0;
  k int;
begin
  select * into s from public.settings where id = 1;
  if not s.referral_enabled then return 0; end if;
  select * into f from public.clients where id = p_friend;
  if not found or f.referred_by is null or f.paid_months_count < 1 then return 0; end if;
  select * into r from public.clients where id = f.referred_by;
  if not found then return 0; end if;

  -- l'amico: il secondo canone è gratis
  insert into public.referral_rewards (referral_client_id, beneficiary_id, kind, note)
  values (f.id, f.id, 'mese_amico', 'Mese gratis: presentato da ' || r.business_name)
  on conflict do nothing;
  get diagnostics k = row_count; n := n + k;

  -- chi presenta: 1 mese gratis, entro il limite annuo
  select count(*) into v_year from public.referral_rewards
   where beneficiary_id = r.id and kind = 'mese_presentatore' and status <> 'annullato'
     and created_at > now() - interval '1 year';
  insert into public.referral_rewards (referral_client_id, beneficiary_id, kind, status, note)
  values (f.id, r.id, 'mese_presentatore',
          case when v_year >= s.referral_max_months_year then 'annullato' else 'da_applicare' end::public.referral_reward_status,
          case when v_year >= s.referral_max_months_year
               then format('Ha presentato %s, ma ha già ricevuto %s mesi gratis negli ultimi 12 mesi (limite raggiunto)', f.business_name, v_year)
               else 'Mese gratis: ha presentato ' || f.business_name end)
  on conflict do nothing;
  get diagnostics k = row_count; n := n + k;

  if n > 0 then
    insert into public.client_notes (client_id, kind, body) values
      (f.id, 'accordo', 'Porta un amico: presentato da ' || r.business_name || '. Il secondo canone è gratis.'),
      (r.id, 'accordo', 'Porta un amico: ha presentato ' || f.business_name || '. Un canone gratis: la copertura si allunga di un mese.');
  end if;
  return n;
end $$;

-- targhette promesse e non ancora consegnate: la promo non le prevede più
update public.referral_rewards
   set status = 'annullato',
       note = concat_ws('. ', note, 'Annullata: dal 4 dicembre 2026 la promo non prevede più la targhetta')
 where kind = 'targhetta' and status = 'da_applicare';

-- ---------- vista della dashboard ----------
drop view public.client_overview;
create view public.client_overview
with (security_invoker = true) as
with s as (select * from public.settings where id = 1),
today as (select public.bank_today() as d),
month_start as (
  select (date_trunc('month', now() at time zone s.timezone) at time zone s.timezone) as ts from s
)
select
  c.*,
  coalesce(t.changes_used, 0)::int                                         as changes_used_this_month,
  case c.plan when 'piano_completo' then s.monthly_change_quota else 0 end as changes_quota,
  coalesce(t.open_tickets, 0)::int                                         as open_tickets,
  greatest(s.loyalty_months - c.paid_months_count, 0)                      as months_to_loyalty,
  case c.plan when 'piano_completo' then s.loyalty_rate_completo else s.loyalty_rate_base end as loyalty_rate,
  case
    when c.loyalty_rate_applied_at is not null            then 'applicata'
    when c.paid_months_count >= s.loyalty_months          then 'da_applicare'
    when c.paid_months_count >= s.loyalty_warning_from    then 'in_arrivo'
    else null
  end                                                                      as loyalty_state,
  p.since                                                                  as changes_period_start,
  p.kind                                                                   as changes_period_kind,
  ref.name                                                                 as referred_by_name,
  ref.code                                                                 as referred_by_code,
  coalesce(rw.friends, 0)::int                                             as referral_friends,
  coalesce(rw.months_applied, 0)::int                                      as referral_months_applied,
  coalesce(rw.pending, 0)::int                                             as referral_pending,
  pk.id                                                                    as package_id,
  pk.status                                                                as package_status,
  pk.months_used                                                           as package_months_used,
  pk.paid_months + pk.gift_months                                          as package_months_total,
  -- rimborso dovuto SOLO se è il Fornitore a chiudere: parte non goduta, in proporzione ai canoni rimasti
  case when pk.status in ('pagato', 'attivo')
       then round(pk.amount_cents::numeric * greatest(pk.paid_months + pk.gift_months - pk.months_used, 0)
                  / (pk.paid_months + pk.gift_months))::int end                    as package_refund_cents,
  case when pk.status = 'attivo' and pk.start_period is not null
       then public.bank_paid_until(c.billing_anchor, pk.start_period + pk.paid_months + pk.gift_months, s.billing_period) end
                                                                           as package_ends_at,
  -- bonifici
  public.payment_ref(c.client_no)                                          as payment_ref,
  b.paid_until                                                             as paid_until,
  b.paid_until + 1                                                         as next_due_on,
  case when b.paid_until is not null and (select d from today) > b.paid_until
       then (select d from today) - b.paid_until else 0 end                as days_overdue,
  case
    when b.paid_until is null or c.subscription_status = 'scaduto'                then null
    when (select d from today) - b.paid_until >= s.close_after_days               then 'da_chiudere'
    when (select d from today) - b.paid_until >= s.suspend_after_days             then 'da_sospendere'
    when (select d from today) - b.paid_until >= s.warn_after_days                then 'secondo_avviso'
    when (select d from today) - b.paid_until >= s.remind_after_days              then 'promemoria'
    when (select d from today) > b.paid_until                                     then 'in_ritardo'
    else 'in_regola'
  end                                                                      as bank_stage
from public.clients c
cross join s
left join lateral (
  select public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) as paid_until
) b on true
-- inizio del periodo delle modifiche:
--   bonifici: primo giorno del canone in corso;
--   Stripe:   ultimo rinnovo pagato;
--   altrimenti il mese solare
left join lateral (
  select
    coalesce(
      case when c.billing_anchor is not null and (select d from today) >= c.billing_anchor
           then (public.bank_period_start(c.billing_anchor, (select d from today), s.billing_period)::timestamp at time zone s.timezone) end,
      lp.paid_at, (select ts from month_start))                            as since,
    case when c.billing_anchor is not null and (select d from today) >= c.billing_anchor then 'canone'
         when lp.paid_at is not null then 'pagamento' else 'mese' end      as kind
    from (select max(coalesce(py.paid_at, py.created_at)) as paid_at
            from public.payments py
           where py.client_id = c.id and py.status = 'pagato' and py.method = 'stripe'
             and (py.counted or (py.stripe_subscription_id is not null
                                 and coalesce(py.billing_reason, '') in ('subscription_create', 'subscription_cycle')))) lp
) p on true
left join lateral (
  select
    count(*) filter (where tk.category = 'modifica_inclusa'
                       and tk.status <> 'rifiutato_extra'
                       and tk.created_at >= p.since)                     as changes_used,
    count(*) filter (where tk.status in ('aperto', 'in_lavorazione'))     as open_tickets
  from public.tickets tk
  where tk.client_id = c.id
) t on true
left join lateral (
  select x.business_name as name, x.referral_code as code from public.clients x where x.id = c.referred_by
) ref on true
left join lateral (
  select
    count(*) filter (where rr.kind = 'mese_presentatore')                                  as friends,
    count(*) filter (where rr.kind in ('mese_presentatore', 'mese_amico') and rr.status = 'applicato') as months_applied,
    count(*) filter (where rr.status = 'da_applicare' and rr.kind <> 'targhetta')          as pending
  from public.referral_rewards rr
  where rr.beneficiary_id = c.id
) rw on true
left join lateral (
  -- il pacchetto aperto, altrimenti l'ultimo
  select ap.* from public.annual_packages ap
   where ap.client_id = c.id
   order by (ap.status in ('in_attesa', 'pagato', 'attivo')) desc, ap.created_at desc
   limit 1
) pk on true;

revoke all on public.client_overview from public, anon;
grant select on public.client_overview to authenticated;

-- ---------- area clienti: canone, causale e copertura ----------
create or replace function public.client_portal(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.portal_client_id(p_token);
  v json;
begin
  select json_build_object(
    'business_name',  o.business_name,
    'plan',           o.plan,
    'subscription_status', o.subscription_status,
    'changes_used',   o.changes_used_this_month,
    'changes_quota',  o.changes_quota,
    'changes_since',  o.changes_period_start,
    'changes_period', o.changes_period_kind,
    'can_open',       o.subscription_status <> 'scaduto',
    'billing', json_build_object(
      'rate',        o.monthly_rate,
      'payment_ref', o.payment_ref,
      'paid_until',  o.paid_until,
      'next_due_on', o.next_due_on),
    'referral', json_build_object(
      'enabled',        s.referral_enabled and o.subscription_status <> 'scaduto',
      'code',           o.referral_code,
      'friends',        o.referral_friends,
      'months_applied', o.referral_months_applied,
      'pending',        o.referral_pending,
      'max_months',     s.referral_max_months_year),
    'package', json_build_object(
      'offer',        s.package_enabled and o.subscription_status <> 'scaduto'
                      and coalesce(o.package_status::text, '') not in ('in_attesa', 'pagato', 'attivo'),
      'status',       o.package_status,
      'months_used',  o.package_months_used,
      'months_total', o.package_months_total,
      'ends_at',      o.package_ends_at,
      'paid_months',  s.package_paid_months,
      'gift_months',  s.package_gift_months,
      'invoice_url',  null),
    'tickets', coalesce((
      select json_agg(json_build_object(
               'id', t.id, 'title', t.title, 'description', t.description,
               'category', t.category, 'status', t.status,
               'created_at', t.created_at, 'closed_at', t.closed_at)
             order by t.created_at desc)
        from (select * from public.tickets where client_id = v_id order by created_at desc limit 50) t
    ), '[]'::json)
  ) into v
  from public.client_overview o
  cross join public.settings s
  where o.id = v_id and s.id = 1;
  return v;
end $$;

-- ---------- email del mattino ----------
-- elenco delle cose da fare oggi; la funzione daily-digest lo manda per email
create or replace function public.bank_digest()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'today', public.bank_today(),
    'overdue', coalesce((
      select json_agg(json_build_object(
               'business_name', o.business_name, 'contact_name', o.contact_name, 'phone', o.phone,
               'payment_ref', o.payment_ref, 'monthly_rate', o.monthly_rate,
               'paid_until', o.paid_until, 'days_overdue', o.days_overdue, 'stage', o.bank_stage)
             order by o.days_overdue desc)
        from public.client_overview o
       where o.bank_stage in ('promemoria', 'secondo_avviso', 'da_sospendere', 'da_chiudere')), '[]'::json),
    'packages_ending', coalesce((
      select json_agg(json_build_object(
               'business_name', o.business_name, 'phone', o.phone, 'ends_at', o.package_ends_at,
               'days_left', o.package_ends_at - public.bank_today(), 'monthly_rate', o.monthly_rate)
             order by o.package_ends_at)
        from public.client_overview o
        cross join public.settings s
       where s.id = 1 and o.package_status = 'attivo' and o.package_ends_at is not null
         and o.package_ends_at - public.bank_today() in (s.package_notice_days, 7)), '[]'::json)
  );
$$;

-- ---------- permessi ----------
revoke execute on function public.bank_add_cover(uuid, text, int, int, date, boolean, text, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.bank_apply_rewards() from public, anon, authenticated;
revoke execute on function public.bank_tick() from public, anon, authenticated;
revoke execute on function public.bank_digest() from public, anon, authenticated;
revoke execute on function public.admin_bank_tick() from public, anon;
revoke execute on function public.record_transfer(uuid, numeric, date, int, date, text) from public, anon;
revoke execute on function public.undo_transfer(bigint) from public, anon;
revoke execute on function public.record_package_transfer(uuid, numeric, date, date, text) from public, anon;
revoke execute on function public.apply_free_month(bigint) from public, anon;
grant  execute on function public.bank_tick() to service_role;
grant  execute on function public.bank_digest() to service_role;
grant  execute on function public.admin_bank_tick() to authenticated;
grant  execute on function public.record_transfer(uuid, numeric, date, int, date, text) to authenticated;
grant  execute on function public.undo_transfer(bigint) to authenticated;
grant  execute on function public.record_package_transfer(uuid, numeric, date, date, text) to authenticated;
grant  execute on function public.apply_free_month(bigint) to authenticated;
