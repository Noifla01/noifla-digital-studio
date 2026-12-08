// Link di pagamento Stripe per l'abbonamento mensile (Stripe Checkout) e link per saldare una fattura non riuscita.
// Senza dipendenze, così si può provare fuori da Supabase con uno Stripe finto.
//
// deps:
//   getClient(id)  -> riga di client_overview letta COME ADMIN (RLS), o null
//   rpc(fn, args)  -> funzioni del database chiamate come admin
//   stripe         -> client Stripe, o null
//   prices         -> { piano_completo: 'price_...', piano_base: 'price_...' } (prezzi mensili pieni)
//   now            -> Date

const PLAN = { piano_completo: 'Piano Completo', piano_base: 'Piano Base' };
const idOf = (v) => (v && typeof v === 'object' ? v.id : v) ?? null;
const DAY = 86400;
const LINK_HOURS = 23;                 // Stripe accetta al massimo 24 ore
const LIVE_SUB = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'];

// giorno AAAA-MM-GG -> secondi Unix alle 9:00 italiane (circa: 8:00 UTC)
function dayStart(iso) { return Math.floor(Date.parse(iso + 'T08:00:00Z') / 1000); }
function addDay(iso) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
function fmt(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4); }

export async function createCheckout(clientId, origin, deps) {
  if (!deps.stripe) return { ok: false, status: 500, error: 'Stripe non configurato: manca STRIPE_SECRET_KEY.' };
  const c = await deps.getClient(clientId);
  if (!c) return { ok: false, status: 404, error: 'Cliente non trovato o accesso non consentito.' };
  const rate = Math.round(Number(c.monthly_rate || 0) * 100);
  if (rate <= 0) return { ok: false, status: 409, error: 'Imposta prima la tariffa mensile del cliente.' };

  // un abbonamento Stripe ancora vivo: niente secondo abbonamento
  if (c.stripe_subscription_id) {
    let sub = null;
    try { sub = await deps.stripe.subscriptions.retrieve(c.stripe_subscription_id); } catch (_) { sub = null; }
    if (sub && LIVE_SUB.includes(sub.status)) {
      return { ok: false, status: 409, error: 'Il cliente ha già un abbonamento Stripe (stato: ' + sub.status + '). ' +
        'Se un pagamento non è riuscito usa «Link per pagare la fattura».' };
    }
  }

  // prezzo: quello standard del piano se la tariffa coincide, altrimenti la tariffa del cliente sullo stesso prodotto
  const priceId = deps.prices && deps.prices[c.plan];
  if (!priceId) {
    return { ok: false, status: 500, error: 'Manca il prezzo Stripe del ' + PLAN[c.plan] + ': imposta STRIPE_PRICE_COMPLETO e STRIPE_PRICE_BASE (vedi supabase/README.md).' };
  }
  const price = await deps.stripe.prices.retrieve(priceId);
  const line = price.unit_amount === rate && price.recurring && price.recurring.interval === 'month'
    ? { price: priceId, quantity: 1 }
    : { price_data: { currency: 'eur', product: idOf(price.product), unit_amount: rate, recurring: { interval: 'month' } }, quantity: 1 };

  // già coperto (bonifico, pacchetto, mese gratis): il primo addebito parte il giorno dopo la copertura
  const now = Math.floor((deps.now || new Date()).getTime() / 1000);
  const sub = {
    metadata: { noifla_client_id: c.id },
    description: 'Canone mensile del sito ' + (c.business_name || '') + ' – ' + PLAN[c.plan],
  };
  let startsOn = null;
  if (c.paid_until) {
    const first = addDay(String(c.paid_until).slice(0, 10));
    const anchor = dayStart(first);
    if (anchor > now + DAY) {
      if (anchor > now + 31 * DAY) {
        return { ok: false, status: 409, error: 'Il cliente è coperto fino al ' + fmt(String(c.paid_until).slice(0, 10)) +
          ': crea il link nell\'ultimo mese, così il primo addebito parte il ' + fmt(first) + '.' };
      }
      sub.billing_cycle_anchor = anchor;
      sub.proration_behavior = 'none';
      startsOn = first;
    }
  }

  const base = String(origin || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) return { ok: false, status: 400, error: 'Indirizzo del sito non valido.' };
  const params = {
    mode: 'subscription',
    line_items: [line],
    payment_method_types: ['card', 'sepa_debit'],
    client_reference_id: c.id,
    metadata: { noifla_client_id: c.id },
    subscription_data: sub,
    locale: 'it',
    billing_address_collection: 'required',
    success_url: base + '/pagamento.html?esito=ok',
    cancel_url: base + '/pagamento.html?esito=annullato',
    expires_at: now + LINK_HOURS * 3600,
  };
  if (c.stripe_customer_id) {
    params.customer = c.stripe_customer_id;
    params.customer_update = { address: 'auto', name: 'auto' };
  } else if (c.email) {
    params.customer_email = c.email;
  }

  const session = await deps.stripe.checkout.sessions.create(params);
  const expires = new Date(session.expires_at * 1000).toISOString();
  await deps.rpc('set_checkout_link', { p_client_id: c.id, p_url: session.url, p_expires_at: expires });
  return { ok: true, url: session.url, expires_at: expires, starts_on: startsOn, amount_cents: rate };
}

// pagamento non riuscito: link della fattura aperta, dove il cliente paga con un'altra carta o un altro conto
export async function openInvoiceLink(clientId, deps) {
  if (!deps.stripe) return { ok: false, status: 500, error: 'Stripe non configurato: manca STRIPE_SECRET_KEY.' };
  const c = await deps.getClient(clientId);
  if (!c) return { ok: false, status: 404, error: 'Cliente non trovato o accesso non consentito.' };
  if (!c.stripe_customer_id) return { ok: false, status: 409, error: 'Il cliente non è collegato a Stripe.' };
  const query = { customer: c.stripe_customer_id, status: 'open', limit: 1 };
  if (c.stripe_subscription_id) query.subscription = c.stripe_subscription_id;
  const list = await deps.stripe.invoices.list(query);
  const inv = list.data && list.data[0];
  if (!inv || !inv.hosted_invoice_url) return { ok: false, status: 404, error: 'Nessuna fattura da pagare su Stripe: il pagamento potrebbe essere già andato a buon fine.' };
  // solo carta e addebito SEPA anche sulla pagina della fattura (se Stripe non lo accetta, il link resta valido)
  try {
    await deps.stripe.invoices.update(inv.id, { payment_settings: { payment_method_types: ['card', 'sepa_debit'] } });
  } catch (_) { /* fattura non modificabile: vale l'impostazione della dashboard */ }
  return { ok: true, url: inv.hosted_invoice_url, amount_cents: inv.amount_due, due_date: inv.due_date || null };
}
