-- Noifla Digital Studio · metodo di pagamento «da scegliere».
--
-- I clienti che arrivano dalla ricerca clienti entrano nel gestionale solo con i dati (nome, telefono, note):
-- il metodo di pagamento resta vuoto finché non lo scegli tu nella scheda (Stripe o bonifico).
-- Con il metodo vuoto il cliente non ha né controlli Stripe né controlli dei bonifici (nessun ritardo, nessun avviso).
-- Il gestionale continua a mandare sempre un metodo quando crei un cliente a mano; il webhook Stripe lo mette a «stripe»
-- quando il cliente paga dal link.

alter table public.clients alter column payment_method drop not null;
alter table public.clients alter column payment_method drop default;

-- i clienti già creati dalla ricerca e mai toccati sul pagamento tornano «da scegliere»
update public.clients c set payment_method = null
 where c.id in (select client_id from public.prospects where client_id is not null)
   and c.stripe_customer_id is null and c.stripe_subscription_id is null and c.checkout_url is null
   and c.billing_anchor is null and c.covered_periods = 0
   and not exists (select 1 from public.payments py where py.client_id = c.id);
