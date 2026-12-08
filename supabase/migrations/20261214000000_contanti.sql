-- Noifla Digital Studio · pagamento in contanti, solo per il pacchetto annuale.
--
-- - Il pacchetto annuale si può registrare come pagato in contanti (oltre che con bonifico): il movimento
--   in payments ha method = 'contanti'. Il limite di legge all'uso del contante (sotto i 5.000 €) è
--   controllato qui sotto.
-- - Un cliente che paga solo in contanti ha payment_method = 'bonifico' (i pagamenti fuori da Stripe registrati
--   a mano: copertura, ritardi e avvisi funzionano allo stesso modo) e transfer_kind = 'contanti'.
--   Nel gestionale e nell'area clienti compare come «Contanti».
-- - L'area clienti riceve il tipo (billing.kind) e come è stato pagato il pacchetto (package.paid_with).

-- tipo di pagamento a mano: anche «contanti»
do $$
declare k text;
begin
  for k in select conname from pg_constraint
            where conrelid = 'public.clients'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%transfer_kind%' loop
    execute format('alter table public.clients drop constraint %I', k);
  end loop;
  for k in select conname from pg_constraint
            where conrelid = 'public.payments'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%method%' and pg_get_constraintdef(oid) like '%omaggio%' loop
    execute format('alter table public.payments drop constraint %I', k);
  end loop;
end $$;

alter table public.clients add constraint clients_transfer_kind_check
  check (transfer_kind in ('periodico', 'ordinario', 'istantaneo', 'contanti'));
alter table public.payments add constraint payments_method_check
  check (method in ('stripe', 'bonifico', 'contanti', 'omaggio'));

-- ---------- pacchetto annuale pagato a mano: con bonifico o in contanti ----------
drop function if exists public.record_package_transfer(uuid, numeric, date, date, text);

create or replace function public.record_package_transfer(
  p_client_id uuid, p_amount numeric, p_received_on date, p_starts_on date default null, p_note text default null,
  p_method text default 'bonifico')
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
  v_how text := case p_method when 'contanti' then 'in contanti' else 'con bonifico' end;
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  if p_method is null or p_method not in ('bonifico', 'contanti') then
    raise exception 'Metodo non valido: bonifico o contanti.' using errcode = 'P0001';
  end if;
  -- limite all'uso del contante: pagamenti da 5.000 € in su non si possono fare in contanti
  if p_method = 'contanti' and p_amount >= 5000 then
    raise exception 'In contanti si può pagare solo sotto i 5.000 €: per questo importo serve un bonifico.' using errcode = 'P0001';
  end if;
  select * into s from public.settings where id = 1;
  if not s.package_enabled then raise exception 'Il pacchetto annuale è disattivato nelle impostazioni.' using errcode = 'P0001'; end if;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'cliente non trovato' using errcode = 'P0001'; end if;
  if c.payment_method = 'stripe' then
    raise exception 'Il cliente paga con Stripe: per il pacchetto in contanti cambia prima il metodo nella scheda Dati.' using errcode = 'P0001';
  end if;
  if c.payment_method = 'regalo' then raise exception 'Sito in regalo: niente pacchetto annuale.' using errcode = 'P0001'; end if;
  if c.subscription_status = 'scaduto' then
    raise exception 'L''abbonamento è scaduto: riattivalo prima di registrare il pacchetto.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.annual_packages where client_id = p_client_id and status in ('in_attesa', 'pagato', 'attivo')) then
    raise exception 'Il cliente ha già un pacchetto annuale aperto.' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Importo non valido.' using errcode = 'P0001'; end if;
  if p_received_on is null or p_received_on > public.bank_today() + 1 then
    raise exception 'Data del pagamento non valida.' using errcode = 'P0001';
  end if;

  -- un cliente senza metodo (arrivato dalla ricerca) prende quello con cui ha pagato
  if c.payment_method is null then
    update public.clients set payment_method = 'bonifico',
           transfer_kind = case p_method when 'contanti' then 'contanti' else 'ordinario' end
     where id = p_client_id;
  end if;

  v_rate := round(coalesce(c.monthly_rate, case c.plan when 'piano_completo' then s.rate_completo else s.rate_base end) * 100)::int;
  v_months := s.package_paid_months + s.package_gift_months;
  if c.billing_anchor is null then
    update public.clients set billing_anchor = coalesce(p_starts_on, p_received_on),
           contract_start_date = coalesce(contract_start_date, p_starts_on, p_received_on)
     where id = p_client_id;
  end if;
  select * into c from public.clients where id = p_client_id;

  insert into public.annual_packages (client_id, status, plan, monthly_rate_cents, paid_months, gift_months, amount_cents,
                                      credit_cents, paid_at, credited_at, start_period, note)
  values (c.id, 'attivo', c.plan, v_rate, s.package_paid_months, s.package_gift_months, round(p_amount * 100)::int,
          v_rate * v_months,
          (p_received_on + time '12:00') at time zone s.timezone, now(), c.covered_periods,
          nullif(trim(coalesce(p_note, '')), ''))
  returning * into v_pkg;

  v := public.bank_add_cover(c.id, p_method, round(p_amount * 100)::int, v_months,
                             p_received_on, false,
                             'Pacchetto annuale ' || v_months || ' canoni'
                               || case when s.package_gift_months > 0 then ' (' || s.package_gift_months || ' in regalo)' else '' end
                               || case when p_method = 'contanti' then ', pagato in contanti' else '' end,
                             v_pkg.id);

  update public.clients set
    last_payment_status = 'pagato',
    last_payment_at     = greatest(coalesce(last_payment_at, v.paid_at), v.paid_at),
    subscription_status = 'attivo'
  where id = c.id;

  insert into public.client_notes (client_id, kind, body)
  values (c.id, 'accordo', format('Pacchetto annuale pagato %s: %s€ per %s canoni%s, dal %s al %s.',
          v_how, to_char(p_amount, 'FM999990.00'), v_months,
          case when s.package_gift_months > 0 then ' (' || s.package_gift_months || ' in regalo)' else '' end,
          to_char(v.covers_from, 'DD/MM/YYYY'), to_char(v.covers_to, 'DD/MM/YYYY')));

  perform public.bank_tick();    -- il primo mese, se è già iniziato, conta subito come mensilità
  return json_build_object('package_id', v_pkg.id, 'covers_from', v.covers_from, 'covers_to', v.covers_to);
end $$;

revoke execute on function public.record_package_transfer(uuid, numeric, date, date, text, text) from public, anon;
grant  execute on function public.record_package_transfer(uuid, numeric, date, date, text, text) to authenticated;

-- ---------- area clienti: tipo di pagamento a mano e come è stato pagato il pacchetto ----------
create or replace function public.client_portal(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.portal_client_id(p_token);
  v_kind text := (select transfer_kind from public.clients where id = v_id);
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
      'kind',        v_kind,
      'rate',        o.monthly_rate,
      'payment_ref', case when o.payment_method = 'bonifico' and v_kind is distinct from 'contanti' then o.payment_ref end,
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
      'offer',        s.package_enabled and o.subscription_status <> 'scaduto' and o.payment_method is distinct from 'regalo'
                      and coalesce(o.package_status::text, '') not in ('in_attesa', 'pagato', 'attivo'),
      'method',       o.payment_method,
      'kind',         v_kind,
      'paid_with',    (select py.method from public.payments py
                        where py.annual_package_id = o.package_id order by py.id desc limit 1),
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
