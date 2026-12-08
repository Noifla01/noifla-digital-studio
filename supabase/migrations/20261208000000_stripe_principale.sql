-- =====================================================================
-- Noifla Digital Studio · Stripe di nuovo, come metodo principale (passo 13)
-- Da eseguire dopo 20261207000000_ricerca_clienti.sql.
--
-- Dal 7 dicembre 2026 i clienti pagano con Stripe (carta o addebito SEPA);
-- il bonifico periodico resta come alternativa per chi lo chiede.
-- Ogni cliente ha il suo metodo (payment_method):
--   · stripe   → abbonamento mensile creato dal link di pagamento del gestionale
--                (Stripe Checkout). Il webhook collega da solo il cliente alla scheda,
--                registra i pagamenti e conta le mensilità.
--                «Coperto fino al» = fine dell'ultimo periodo pagato su Stripe.
--   · bonifico → come prima: canoni coperti dai bonifici segnati nel gestionale.
-- I mesi gratis «Porta un amico» diventano un credito su Stripe per chi paga con Stripe
-- e un canone coperto in più per chi paga con bonifico.
-- =====================================================================

-- ---------- clienti ----------
alter table public.clients
  add column payment_method      text not null default 'stripe' check (payment_method in ('stripe', 'bonifico')),
  add column checkout_url        text,          -- ultimo link di pagamento Stripe creato dal gestionale
  add column checkout_expires_at timestamptz;   -- il link vale 24 ore

-- chi ha già dei bonifici resta con il bonifico
update public.clients set payment_method = 'bonifico' where billing_anchor is not null or covered_periods > 0;

-- ---------- collegamento automatico dal link di pagamento (usato dal webhook) ----------
-- Il link porta l'id della scheda cliente nei metadata: al pagamento il webhook
-- collega customer e abbonamento Stripe alla scheda. I pagamenti arrivati prima
-- vengono collegati dal trigger clients_link_orphan_payments.
create or replace function public.stripe_link_client(p_client_id uuid, p_customer text, p_subscription text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.clients;
begin
  if p_client_id is null or p_customer is null then return 'niente da collegare'; end if;
  select * into c from public.clients where id = p_client_id for update;
  if not found then return 'scheda cliente non trovata'; end if;
  if exists (select 1 from public.clients where stripe_customer_id = p_customer and id <> p_client_id) then
    return 'customer già collegato a un altro cliente: controlla a mano';
  end if;
  if c.stripe_customer_id is not distinct from p_customer
     and (p_subscription is null or c.stripe_subscription_id is not distinct from p_subscription)
     and c.payment_method = 'stripe' then
    return 'già collegato';
  end if;

  update public.clients set
    stripe_customer_id     = p_customer,
    stripe_subscription_id = coalesce(p_subscription, stripe_subscription_id),
    payment_method         = 'stripe',
    checkout_url           = null,
    checkout_expires_at    = null,
    subscription_status    = case when subscription_status = 'scaduto' then 'attivo' else subscription_status end,
    contract_start_date    = coalesce(contract_start_date, public.bank_today())
  where id = p_client_id;

  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', 'Abbonamento Stripe attivato dal link di pagamento'
          || case when c.payment_method = 'bonifico' then ' (prima pagava con bonifico)' else '' end || '.');
  return 'collegato';
end $$;

-- ---------- link di pagamento creato (usato dalla funzione stripe-checkout, come admin) ----------
create or replace function public.set_checkout_link(p_client_id uuid, p_url text, p_expires_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  update public.clients set checkout_url = p_url, checkout_expires_at = p_expires_at where id = p_client_id;
  return found;
end $$;

-- ---------- mesi gratis: credito su Stripe o canone coperto, secondo il metodo ----------
create or replace function public.referral_pending_credits()
returns table (id bigint, kind public.referral_reward_kind, beneficiary_id uuid, business_name text,
               stripe_customer_id text, amount_cents int, note text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.referral_rewards rr
     set status = 'annullato',
         note = coalesce(rr.note || '. ', '') || 'Annullato: abbonamento cessato prima dell''accredito'
    from public.clients c
   where c.id = rr.beneficiary_id and rr.status = 'da_applicare'
     and rr.kind in ('mese_amico', 'mese_presentatore') and c.subscription_status = 'scaduto';

  return query
  select rr.id, rr.kind, c.id, c.business_name, c.stripe_customer_id,
         round(coalesce(c.monthly_rate, 0) * 100)::int, rr.note
    from public.referral_rewards rr
    join public.clients c on c.id = rr.beneficiary_id
   where rr.status = 'da_applicare'
     and rr.kind in ('mese_amico', 'mese_presentatore')
     and c.payment_method = 'stripe'
     and c.stripe_customer_id is not null
     and c.subscription_status = 'attivo'
     and c.last_payment_status is distinct from 'fallito'
     and coalesce(c.monthly_rate, 0) > 0
   order by rr.created_at
   limit 50;
end $$;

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
       and c.payment_method = 'bonifico'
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

-- ---------- lavoro di ogni giorno: i ritardi dei bonifici valgono solo per chi paga con bonifico ----------
-- (per Stripe lo stato lo aggiornano gli eventi del webhook)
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
   where c.payment_method = 'bonifico' and c.billing_anchor is not null and c.subscription_status = 'attivo'
     and v_today - public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) >= s.remind_after_days;
  get diagnostics v_late = row_count;

  update public.clients c set subscription_status = 'attivo'
   where c.payment_method = 'bonifico' and c.billing_anchor is not null and c.subscription_status = 'in_rinnovo'
     and public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) >= v_today;
  get diagnostics v_back = row_count;

  return json_build_object('pacchetti', v_pkg, 'mesi_gratis', v_rewards, 'in_ritardo', v_late, 'tornati_attivi', v_back);
end $$;

-- ---------- vista della dashboard ----------
-- Come in 20261206 più: «coperto fino al» anche per Stripe e lo stato del ritardo
-- solo quando Stripe segnala un pagamento non riuscito.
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
  case when pk.status in ('pagato', 'attivo')
       then round(pk.amount_cents::numeric * greatest(pk.paid_months + pk.gift_months - pk.months_used, 0)
                  / (pk.paid_months + pk.gift_months))::int end                    as package_refund_cents,
  case when pk.status = 'attivo' and pk.start_period is not null
       then public.bank_paid_until(c.billing_anchor, pk.start_period + pk.paid_months + pk.gift_months, s.billing_period) end
                                                                           as package_ends_at,
  public.package_price(c.plan, c.loyalty_rate_applied_at is not null)     as package_price,
  public.package_price(c.plan, true)                                       as package_price_reduced,
  greatest(s.restyling_after_months - c.paid_months_count, 0)              as months_to_restyling,
  case
    when c.restyling_done_at is not null                       then 'fatto'
    when c.restyling_declined_at is not null                   then 'rifiutato'
    when c.paid_months_count >= s.restyling_after_months       then 'disponibile'
    when c.paid_months_count >= s.restyling_after_months - 2   then 'in_arrivo'
    else null
  end                                                                      as restyling_state,
  -- pagamenti (bonifico o Stripe)
  public.payment_ref(c.client_no)                                          as payment_ref,
  b.paid_until                                                             as paid_until,
  b.paid_until + 1                                                         as next_due_on,
  case when b.paid_until is not null and (select d from today) > b.paid_until
       then (select d from today) - b.paid_until else 0 end                as days_overdue,
  case
    when b.paid_until is null or c.subscription_status = 'scaduto'                then null
    -- Stripe rinnova da solo: è in ritardo solo se Stripe segnala un pagamento non riuscito
    when c.payment_method = 'stripe' and c.subscription_status <> 'in_rinnovo'
         and c.last_payment_status is distinct from 'fallito'                     then 'in_regola'
    when (select d from today) - b.paid_until >= s.close_after_days               then 'da_chiudere'
    when (select d from today) - b.paid_until >= s.suspend_after_days             then 'da_sospendere'
    when (select d from today) - b.paid_until >= s.warn_after_days                then 'secondo_avviso'
    when (select d from today) - b.paid_until >= s.remind_after_days              then 'promemoria'
    when (select d from today) > b.paid_until                                     then 'in_ritardo'
    else 'in_regola'
  end                                                                      as bank_stage,
  coalesce(sp.failed, false)                                               as stripe_failed_open
from public.clients c
cross join s
left join lateral (
  select case when c.payment_method = 'stripe'
    then (select (max(py.period_end) at time zone s.timezone)::date - 1
            from public.payments py
           where py.client_id = c.id and py.method = 'stripe' and py.status = 'pagato'
             and py.stripe_subscription_id is not null and py.period_end is not null)
    else public.bank_paid_until(c.billing_anchor, c.covered_periods, s.billing_period) end as paid_until
) b on true
-- ultima fattura Stripe non riuscita (non ancora seguita da un pagamento)
left join lateral (
  select exists (
    select 1 from public.payments f
     where f.client_id = c.id and f.method = 'stripe' and f.status = 'fallito'
       and not exists (select 1 from public.payments ok where ok.client_id = c.id and ok.method = 'stripe'
                        and ok.status = 'pagato' and coalesce(ok.paid_at, ok.created_at) > f.created_at)
  ) as failed
) sp on true
left join lateral (
  select
    coalesce(
      case when c.payment_method = 'bonifico' and c.billing_anchor is not null and (select d from today) >= c.billing_anchor
           then (public.bank_period_start(c.billing_anchor, (select d from today), s.billing_period)::timestamp at time zone s.timezone) end,
      lp.paid_at, (select ts from month_start))                            as since,
    case when c.payment_method = 'bonifico' and c.billing_anchor is not null and (select d from today) >= c.billing_anchor then 'canone'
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
  select ap.* from public.annual_packages ap
   where ap.client_id = c.id
   order by (ap.status in ('in_attesa', 'pagato', 'attivo')) desc, ap.created_at desc
   limit 1
) pk on true;

revoke all on public.client_overview from public, anon;
grant select on public.client_overview to authenticated;

-- ---------- area clienti: metodo di pagamento e link della fattura del pacchetto ----------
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
      'method',      o.payment_method,
      'rate',        o.monthly_rate,
      'payment_ref', case when o.payment_method = 'bonifico' then o.payment_ref end,
      'paid_until',  o.paid_until,
      'next_due_on', o.next_due_on,
      'failed',      o.payment_method = 'stripe' and (o.stripe_failed_open or o.subscription_status = 'in_rinnovo')),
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
      'method',       o.payment_method,
      'status',       o.package_status,
      'months_used',  o.package_months_used,
      'months_total', o.package_months_total,
      'ends_at',      o.package_ends_at,
      'paid_months',  s.package_paid_months,
      'gift_months',  s.package_gift_months,
      'price',        o.package_price,
      'full_price',   o.monthly_rate * s.package_paid_months,
      'invoice_url',  case when o.package_status = 'in_attesa'
                           then (select ap.stripe_invoice_url from public.annual_packages ap where ap.id = o.package_id) end),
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

-- ---------- email del mattino: anche il metodo di pagamento ----------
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
               'payment_ref', o.payment_ref, 'monthly_rate', o.monthly_rate, 'method', o.payment_method,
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
         and o.package_ends_at - public.bank_today() in (s.package_notice_days, 7)), '[]'::json),
    'unlinked_stripe', (select count(*) from public.payments where client_id is null and stripe_customer_id is not null)
  );
$$;

-- ---------- permessi ----------
revoke execute on function public.stripe_link_client(uuid, text, text) from public, anon, authenticated;
grant  execute on function public.stripe_link_client(uuid, text, text) to service_role;
revoke execute on function public.set_checkout_link(uuid, text, timestamptz) from public, anon;
grant  execute on function public.set_checkout_link(uuid, text, timestamptz) to authenticated;
revoke execute on function public.bank_tick() from public, anon, authenticated;
revoke execute on function public.bank_apply_rewards() from public, anon, authenticated;
revoke execute on function public.bank_digest() from public, anon, authenticated;
revoke execute on function public.referral_pending_credits() from public, anon, authenticated;
grant  execute on function public.bank_tick() to service_role;
grant  execute on function public.bank_digest() to service_role;
grant  execute on function public.referral_pending_credits() to service_role;
