-- =====================================================================
-- Noifla Digital Studio · pacchetto annuale scontato e restyling dopo 36 mesi
-- Da eseguire dopo 20261204000000_bonifici.sql.
--
-- 1. Pacchetto annuale: dal 6 dicembre 2026 non ci sono più mesi in regalo.
--    Il cliente paga 12 canoni in anticipo a un prezzo fisso scontato:
--      Completo 499€ (invece di 588€), Base 299€ (invece di 348€);
--      con la tariffa ridotta dopo 36 mesi: Completo 299€, Base 249€.
--    I pacchetti già aperti restano come sono (12 + 2).
-- 2. Restyling incluso: dopo 36 mensilità pagate il cliente ha diritto a un
--    restyling del sito (grafica nuova, stessa struttura), una volta sola.
--    Non rientra nelle 3 modifiche al mese. Se il cliente non lo vuole si segna come
--    rifiutato, e si può riaprire se cambia idea.
-- =====================================================================

-- ---------- impostazioni ----------
alter table public.settings
  add column package_price_completo         numeric(8,2) not null default 499 check (package_price_completo > 0),
  add column package_price_base             numeric(8,2) not null default 299 check (package_price_base > 0),
  add column package_price_completo_ridotto numeric(8,2) not null default 299 check (package_price_completo_ridotto > 0),
  add column package_price_base_ridotto     numeric(8,2) not null default 249 check (package_price_base_ridotto > 0),
  add column restyling_after_months         int not null default 36 check (restyling_after_months > 0);

alter table public.settings alter column package_gift_months set default 0;
update public.settings set package_gift_months = 0 where id = 1;

alter table public.clients
  add column restyling_done_at     timestamptz,   -- quando è stato fatto il restyling incluso
  add column restyling_declined_at timestamptz;   -- quando il cliente l'ha rifiutato (si può riaprire)

-- prezzo del pacchetto annuale per piano, con o senza la tariffa ridotta dopo 36 mesi
create or replace function public.package_price(p_plan public.plan_type, p_reduced boolean)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_plan = 'piano_completo' and p_reduced then s.package_price_completo_ridotto
    when p_plan = 'piano_completo'               then s.package_price_completo
    when p_reduced                               then s.package_price_base_ridotto
    else                                              s.package_price_base
  end
  from public.settings s where s.id = 1;
$$;

-- ---------- pacchetto con Stripe (per quando si userà): fattura a prezzo fisso ----------
create or replace function public.package_open(p_client_id uuid)
returns public.annual_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  s     public.settings;
  c     public.clients;
  v_rate int;
  v_pkg public.annual_packages;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into s from public.settings where id = 1;
  if not s.package_enabled then raise exception 'Il pacchetto annuale è disattivato nelle impostazioni.' using errcode = 'P0001'; end if;

  select * into c from public.clients where id = p_client_id;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if c.stripe_customer_id is null then
    raise exception 'Inserisci prima lo Stripe customer ID del cliente.' using errcode = 'P0001';
  end if;
  if c.subscription_status = 'scaduto' then
    raise exception 'L''abbonamento è scaduto: riattivalo prima di proporre il pacchetto.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.annual_packages where client_id = p_client_id and status in ('in_attesa', 'pagato', 'attivo')) then
    raise exception 'Il cliente ha già un pacchetto annuale aperto.' using errcode = 'P0001';
  end if;

  v_rate := round(coalesce(c.monthly_rate,
                           case c.plan when 'piano_completo' then s.rate_completo else s.rate_base end) * 100)::int;
  if v_rate <= 0 then raise exception 'Il cliente non ha una tariffa valida.' using errcode = 'P0001'; end if;

  insert into public.annual_packages (client_id, plan, monthly_rate_cents, paid_months, gift_months, amount_cents)
  values (c.id, c.plan, v_rate, s.package_paid_months, s.package_gift_months,
          round(public.package_price(c.plan, c.loyalty_rate_applied_at is not null) * 100)::int)
  returning * into v_pkg;
  return v_pkg;
end $$;

-- il credito su Stripe copre i canoni al prezzo pieno: lo sconto è già nella fattura
create or replace function public.package_mark_paid(p_id bigint, p_invoice_id text, p_total_cents int, p_paid_at timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.annual_packages;
begin
  select * into v from public.annual_packages where id = p_id for update;
  if not found then return 'pacchetto non trovato'; end if;
  if v.stripe_invoice_id is not null and v.stripe_invoice_id <> p_invoice_id then return 'fattura diversa: ignorato'; end if;
  if v.status <> 'in_attesa' then return 'già registrato (' || v.status || ')'; end if;

  update public.annual_packages set
    status            = 'pagato',
    stripe_invoice_id = p_invoice_id,
    paid_at           = coalesce(p_paid_at, now()),
    credit_cents      = (paid_months + gift_months) * monthly_rate_cents
  where id = p_id;

  insert into public.client_notes (client_id, kind, body)
  values (v.client_id, 'accordo', 'Pacchetto annuale pagato: ' || (v.paid_months + v.gift_months) || ' canoni'
          || case when v.gift_months > 0 then ' (' || v.gift_months || ' in regalo)' else '' end || '.');
  return 'pacchetto pagato';
end $$;

-- ---------- pacchetto pagato con un solo bonifico ----------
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
  v_months int;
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
  v_months := s.package_paid_months + s.package_gift_months;
  if c.billing_anchor is null then
    update public.clients set billing_anchor = coalesce(p_starts_on, p_received_on),
           contract_start_date = coalesce(contract_start_date, p_starts_on, p_received_on)
     where id = p_client_id;
    select * into c from public.clients where id = p_client_id;
  end if;

  insert into public.annual_packages (client_id, status, plan, monthly_rate_cents, paid_months, gift_months, amount_cents,
                                      credit_cents, paid_at, credited_at, start_period, note)
  values (c.id, 'attivo', c.plan, v_rate, s.package_paid_months, s.package_gift_months, round(p_amount * 100)::int,
          v_rate * v_months,
          (p_received_on + time '12:00') at time zone s.timezone, now(), c.covered_periods,
          nullif(trim(coalesce(p_note, '')), ''))
  returning * into v_pkg;

  v := public.bank_add_cover(c.id, 'bonifico', round(p_amount * 100)::int, v_months,
                             p_received_on, false,
                             'Pacchetto annuale ' || v_months || ' canoni'
                               || case when s.package_gift_months > 0 then ' (' || s.package_gift_months || ' in regalo)' else '' end,
                             v_pkg.id);

  update public.clients set
    last_payment_status = 'pagato',
    last_payment_at     = greatest(coalesce(last_payment_at, v.paid_at), v.paid_at),
    subscription_status = 'attivo'
  where id = c.id;

  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', format('Pacchetto annuale pagato con bonifico: %s€ per %s canoni%s, dal %s al %s.',
          to_char(p_amount, 'FM999990.00'), v_months,
          case when s.package_gift_months > 0 then ' (' || s.package_gift_months || ' in regalo)' else '' end,
          to_char(v.covers_from, 'DD/MM/YYYY'), to_char(v.covers_to, 'DD/MM/YYYY')));

  perform public.bank_tick();    -- il primo mese, se è già iniziato, conta subito come mensilità
  return json_build_object('package_id', v_pkg.id, 'covers_from', v.covers_from, 'covers_to', v.covers_to);
end $$;

-- ---------- restyling incluso: segnato come fatto dal gestionale ----------
create or replace function public.mark_restyling_done(p_client_id uuid, p_note text default null)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  c public.clients;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into s from public.settings where id = 1;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if c.restyling_done_at is not null then
    raise exception 'Restyling già segnato il %.', to_char(c.restyling_done_at, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if c.paid_months_count < s.restyling_after_months then
    raise exception 'Mancano % mensilità al restyling incluso.', s.restyling_after_months - c.paid_months_count using errcode = 'P0001';
  end if;
  update public.clients set restyling_done_at = now(), restyling_declined_at = null where id = p_client_id;
  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', 'Restyling incluso fatto dopo ' || c.paid_months_count || ' mensilità pagate.'
          || coalesce(' ' || nullif(trim(coalesce(p_note, '')), ''), ''));
  return now();
end $$;

-- il cliente non vuole il restyling: resta segnato, ma si può riaprire se cambia idea
create or replace function public.mark_restyling_declined(p_client_id uuid, p_note text default null)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
  c public.clients;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into s from public.settings where id = 1;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if c.restyling_done_at is not null then
    raise exception 'Il restyling è già stato fatto il %.', to_char(c.restyling_done_at, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if c.restyling_declined_at is not null then
    raise exception 'Restyling già segnato come rifiutato il %.', to_char(c.restyling_declined_at, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if c.paid_months_count < s.restyling_after_months then
    raise exception 'Mancano % mensilità al restyling incluso.', s.restyling_after_months - c.paid_months_count using errcode = 'P0001';
  end if;
  update public.clients set restyling_declined_at = now() where id = p_client_id;
  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', 'Restyling incluso rifiutato dal cliente.' || coalesce(' ' || nullif(trim(coalesce(p_note, '')), ''), ''));
  return now();
end $$;

-- il cliente ha cambiato idea: il restyling torna disponibile
create or replace function public.reopen_restyling(p_client_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.clients;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if c.restyling_declined_at is null then return false; end if;
  update public.clients set restyling_declined_at = null where id = p_client_id;
  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', 'Il cliente ha cambiato idea: restyling incluso di nuovo disponibile (rifiutato il '
          || to_char(c.restyling_declined_at, 'DD/MM/YYYY') || ').');
  return true;
end $$;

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
  -- pacchetto annuale a prezzo fisso: prezzo di oggi e prezzo con la tariffa ridotta
  public.package_price(c.plan, c.loyalty_rate_applied_at is not null)     as package_price,
  public.package_price(c.plan, true)                                       as package_price_reduced,
  -- restyling incluso dopo 36 mensilità pagate (una volta sola)
  greatest(s.restyling_after_months - c.paid_months_count, 0)              as months_to_restyling,
  case
    when c.restyling_done_at is not null                       then 'fatto'
    when c.restyling_declined_at is not null                   then 'rifiutato'
    when c.paid_months_count >= s.restyling_after_months       then 'disponibile'
    when c.paid_months_count >= s.restyling_after_months - 2   then 'in_arrivo'
    else null
  end                                                                      as restyling_state,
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

-- ---------- area clienti ----------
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
      'price',        o.package_price,
      'full_price',   o.monthly_rate * s.package_paid_months,
      'invoice_url',  null),
    'restyling', json_build_object(
      'state',        o.restyling_state,
      'months_left',  o.months_to_restyling,
      'after',        s.restyling_after_months),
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

-- ---------- permessi ----------
revoke execute on function public.package_price(public.plan_type, boolean) from public, anon;
revoke execute on function public.mark_restyling_done(uuid, text) from public, anon;
grant  execute on function public.package_price(public.plan_type, boolean) to authenticated;
grant  execute on function public.mark_restyling_done(uuid, text) to authenticated;
revoke execute on function public.mark_restyling_declined(uuid, text) from public, anon;
revoke execute on function public.reopen_restyling(uuid) from public, anon;
grant  execute on function public.mark_restyling_declined(uuid, text) to authenticated;
grant  execute on function public.reopen_restyling(uuid) to authenticated;
