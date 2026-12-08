// Noifla Digital Studio · link di pagamento Stripe (Supabase Edge Function, Deno).
//
// La chiamano i pulsanti della scheda cliente del gestionale, con il login dell'admin:
//   { action: 'create', client_id }   -> link Stripe Checkout per l'abbonamento mensile (carta o addebito SEPA)
//   { action: 'invoice', client_id }  -> link della fattura non pagata, per saldarla con un altro metodo
// Il link si manda al cliente su WhatsApp. Quando paga, il webhook stripe-webhook
// collega da solo customer e abbonamento Stripe alla scheda (metadata noifla_client_id).
//
// Pubblicazione:  supabase functions deploy stripe-checkout
//   (il controllo del login Supabase resta ATTIVO: senza sessione la richiesta è rifiutata)
// Segreti:        STRIPE_SECRET_KEY (già impostato per il webhook)
//                 STRIPE_PRICE_COMPLETO=price_...   (49€ al mese)
//                 STRIPE_PRICE_BASE=price_...       (29€ al mese)
//                 SITE_URL=https://noifla-digital-studio.pages.dev  (pagina di ritorno dopo il pagamento;
//                   se manca si usa l'indirizzo da cui è aperto il gestionale)
//                 ALLOWED_ORIGINS=https://noifla-digital-studio.pages.dev (facoltativo, separati da virgola)

import Stripe from 'npm:stripe@17.7.0';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { createCheckout, openInvoiceLink } from './handler.js';

const stripeKey = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const stripe = stripeKey ? new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() }) : null;
const prices = {
  piano_completo: Deno.env.get('STRIPE_PRICE_COMPLETO') ?? '',
  piano_base: Deno.env.get('STRIPE_PRICE_BASE') ?? '',
};
const siteUrl = Deno.env.get('SITE_URL') ?? '';
const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function cors(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': !allowed.length ? '*' : (allowed.includes(origin) ? origin : allowed[0]),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

Deno.serve(async (req) => {
  const headers = cors(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return Response.json({ error: 'Metodo non consentito' }, { status: 405, headers });

  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: isAdmin } = await supabase.rpc('is_admin');
  if (isAdmin !== true) return Response.json({ error: 'Non autorizzato' }, { status: 403, headers });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* corpo non valido */ }
  const clientId = typeof body.client_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.client_id) ? body.client_id : '';
  if (!clientId) return Response.json({ ok: false, error: 'client_id mancante' }, { status: 400, headers });

  // pagina di ritorno: SITE_URL, altrimenti il sito da cui è aperto il gestionale (solo se è tra quelli permessi)
  const origin = req.headers.get('origin') ?? '';
  const returnBase = siteUrl || (!allowed.length || allowed.includes(origin) ? origin : allowed[0] || '');

  const deps = {
    stripe,
    prices,
    now: new Date(),
    getClient: async (id: string) => {
      const { data, error } = await supabase.from('client_overview').select('*').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data;
    },
  };

  try {
    let result;
    if (body.action === 'create') result = await createCheckout(clientId, returnBase, deps);
    else if (body.action === 'invoice') result = await openInvoiceLink(clientId, deps);
    else return Response.json({ ok: false, error: 'Azione non valida' }, { status: 400, headers });
    console.log('stripe-checkout', body.action, clientId, result.ok ? 'ok' : result.error);
    return Response.json(result, { status: result.ok ? 200 : result.status, headers });
  } catch (err) {
    console.error('stripe-checkout', body.action, clientId, (err as Error).message);
    return Response.json({ ok: false, error: 'Stripe: ' + (err as Error).message }, { status: 502, headers });
  }
});
