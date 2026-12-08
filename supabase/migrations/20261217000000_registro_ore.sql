-- Noifla · registro delle ore sui ticket (dicembre 2026)
--
-- Le modifiche a parte (Piano Base, extra) si pagano a ore. Per far vedere al cliente il lavoro fatto:
--   • stima: prima di iniziare Noifla propone una stima in minuti, il cliente la approva o la rifiuta
--     dalla sua area clienti; se la stima cambia, torna da approvare;
--   • registro: ogni sessione di lavoro (giorno, minuti, cosa è stato fatto), visibile al cliente;
--   • totale: si conta a quarti d'ora, minimo 15 minuti, alla tariffa oraria delle impostazioni.
--     L'importo vale solo per i ticket «extra / preventivo»; negli altri il tempo si vede ma è incluso.

alter table public.settings add column if not exists hourly_rate numeric(8,2) not null default 20 check (hourly_rate >= 0);

alter table public.tickets
  add column if not exists estimate_minutes int check (estimate_minutes between 1 and 6000),
  add column if not exists estimate_status text check (estimate_status in ('proposta', 'approvata', 'rifiutata')),
  add column if not exists estimate_answered_at timestamptz;
alter table public.tickets drop constraint if exists tickets_estimate_check;
alter table public.tickets add constraint tickets_estimate_check check ((estimate_minutes is null) = (estimate_status is null));

-- una stima nuova o cambiata torna sempre «da approvare»: l'approvazione la dà solo il cliente
create or replace function public.tickets_estimate_reset()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.estimate_minutes is distinct from old.estimate_minutes then
    new.estimate_status := case when new.estimate_minutes is null then null else 'proposta' end;
    new.estimate_answered_at := null;
  end if;
  return new;
end $$;
drop trigger if exists tickets_estimate_reset on public.tickets;
create trigger tickets_estimate_reset before update of estimate_minutes on public.tickets
  for each row execute function public.tickets_estimate_reset();

create table if not exists public.ticket_work (
  id         bigint generated always as identity primary key,
  ticket_id  bigint not null references public.tickets(id) on delete cascade,
  worked_on  date not null default ((now() at time zone 'Europe/Rome')::date),
  minutes    int  not null check (minutes between 1 and 720),
  note       text not null check (length(trim(note)) between 3 and 300),
  created_at timestamptz not null default now()
);
create index if not exists ticket_work_ticket_idx on public.ticket_work (ticket_id, worked_on);
alter table public.ticket_work enable row level security;
drop policy if exists "admin gestisce il registro ore" on public.ticket_work;
create policy "admin gestisce il registro ore" on public.ticket_work
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.ticket_work from anon;
revoke truncate, trigger, references on public.ticket_work from authenticated;

-- minuti da pagare: a quarti d'ora, minimo 15
create or replace function public.billable_minutes(p_minutes int)
returns int language sql immutable set search_path = '' as $$
  select case when coalesce(p_minutes, 0) <= 0 then 0 else greatest(15, (ceil(p_minutes / 15.0) * 15)::int) end
$$;

-- area clienti: come prima, più tariffa oraria e, per ogni ticket, stima e registro ore
create or replace function public.client_portal(p_token text)
 returns json
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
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
    'hourly_rate',    s.hourly_rate,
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
               'created_at', t.created_at, 'closed_at', t.closed_at,
               'estimate', case when t.estimate_minutes is not null then json_build_object(
                  'minutes', t.estimate_minutes, 'status', t.estimate_status, 'answered_at', t.estimate_answered_at) end,
               'work', coalesce(w.entries, '[]'::json),
               'minutes', coalesce(w.total, 0),
               'billable_minutes', public.billable_minutes(w.total),
               'amount', case when t.category = 'extra_preventivo' and coalesce(w.total, 0) > 0
                              then round(public.billable_minutes(w.total) * s.hourly_rate / 60.0, 2) end)
             order by t.created_at desc)
        from (select * from public.tickets where client_id = v_id order by created_at desc limit 50) t
        left join lateral (
          select sum(tw.minutes)::int as total,
                 json_agg(json_build_object('on', tw.worked_on, 'minutes', tw.minutes, 'note', tw.note)
                          order by tw.worked_on, tw.id) as entries
            from public.ticket_work tw where tw.ticket_id = t.id
        ) w on true
    ), '[]'::json)
  ) into v
  from public.client_overview o
  cross join public.settings s
  where o.id = v_id and s.id = 1;
  return v;
end $function$;

-- il cliente approva o rifiuta la stima di un suo ticket
create or replace function public.client_portal_answer_estimate(p_token text, p_ticket_id bigint, p_accept boolean)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.portal_client_id(p_token);
begin
  if p_accept is null then raise exception 'risposta non valida' using errcode = '22023'; end if;
  update public.tickets
     set estimate_status = case when p_accept then 'approvata' else 'rifiutata' end,
         estimate_answered_at = now()
   where id = p_ticket_id and client_id = v_id and estimate_status = 'proposta';
  if not found then
    raise exception 'questa stima non è più da approvare: ricarica la pagina' using errcode = 'P0001';
  end if;
  return public.client_portal(p_token);
end $$;

revoke execute on function public.client_portal(text) from public;
grant  execute on function public.client_portal(text) to anon, authenticated;
revoke execute on function public.client_portal_answer_estimate(text, bigint, boolean) from public;
grant  execute on function public.client_portal_answer_estimate(text, bigint, boolean) to anon, authenticated;
