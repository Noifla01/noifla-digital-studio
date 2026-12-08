// Traduce un evento Stripe (già verificato) in una chiamata alle funzioni del database.
// File separato e senza dipendenze, così si può provare anche fuori da Supabase.
// Gestisce sia il formato classico delle fatture (invoice.subscription) sia quello
// delle versioni API più recenti (invoice.parent.subscription_details.subscription).

const idOf = (v) => (v && typeof v === 'object' ? v.id : v) ?? null;
const isoOf = (s) => (s ? new Date(s * 1000).toISOString() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// id della scheda cliente messo dal link di pagamento del gestionale nei metadata dell'abbonamento
// (le fatture ne portano una copia). Solo l'abbonamento, non la fattura: le fatture del pacchetto
// annuale hanno metadata propri e non devono cambiare il metodo di pagamento del cliente.
export function clientHint(invoice) {
  const md = (invoice.subscription_details && invoice.subscription_details.metadata) ||
    (invoice.parent && invoice.parent.subscription_details && invoice.parent.subscription_details.metadata) || {};
  return UUID.test(String(md.noifla_client_id || '')) ? md.noifla_client_id : null;
}

export async function handleStripeEvent(event, rpc) {
  const o = event.data.object;
  switch (event.type) {
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const paid = event.type === 'invoice.paid';
      const line = o.lines && o.lines.data && o.lines.data[0];
      const subscription =
        idOf(o.subscription) ??
        idOf(o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription) ??
        null;
      // prima collega il cliente (se la fattura arriva prima di checkout.session.completed)
      const hint = clientHint(o);
      const linked = hint && idOf(o.customer)
        ? await rpc('stripe_link_client', { p_client_id: hint, p_customer: idOf(o.customer), p_subscription: subscription })
        : null;
      const applied = await rpc('stripe_apply_invoice', {
        p_event_id: event.id,
        p_event_type: event.type,
        p_invoice_id: o.id,
        p_customer: idOf(o.customer),
        p_subscription: subscription,
        p_billing_reason: o.billing_reason ?? null,
        p_paid: paid,
        p_amount_cents: paid ? (o.amount_paid ?? 0) : (o.amount_due ?? 0),
        p_currency: o.currency ?? 'eur',
        p_paid_at: isoOf(o.status_transitions && o.status_transitions.paid_at),
        p_period_start: isoOf((line && line.period && line.period.start) ?? o.period_start),
        p_period_end: isoOf((line && line.period && line.period.end) ?? o.period_end),
      });
      return linked && linked !== 'già collegato' ? linked + ' · ' + applied : applied;
    }
    // il cliente ha pagato dal link del gestionale: customer e abbonamento vanno sulla sua scheda
    case 'checkout.session.completed': {
      const id = o.metadata && o.metadata.noifla_client_id;
      if (o.mode !== 'subscription' || !UUID.test(String(id || ''))) return 'ignorato: non è un link del gestionale';
      return rpc('stripe_link_client', { p_client_id: id, p_customer: idOf(o.customer), p_subscription: idOf(o.subscription) });
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const item = o.items && o.items.data && o.items.data[0];
      return rpc('stripe_apply_subscription', {
        p_event_id: event.id,
        p_event_type: event.type,
        p_customer: idOf(o.customer),
        p_subscription: o.id,
        p_status: o.status ?? null,
        p_unit_amount_cents: (item && item.price && item.price.unit_amount) ?? null,
      });
    }
    default:
      return 'ignorato: evento non gestito';
  }
}
