// Noifla Digital Studio · email del mattino (Supabase Edge Function, Deno).
//
// La chiama ogni mattina il workflow GitHub `.github/workflows/avvisi-mattina.yml`.
// Fa i conti del giorno (mesi dei pacchetti, mesi gratis, ritardi) e, se c'è qualcosa
// da fare, manda all'admin un'email con bonifici in ritardo, pacchetti in scadenza e 36 mesi.
//
// Pubblicazione:  supabase functions deploy daily-digest --no-verify-jwt
//   (--no-verify-jwt perché GitHub non ha un login Supabase: la richiesta è accettata
//    solo con l'intestazione x-digest-secret uguale al segreto DIGEST_SECRET)
// Segreti:        DIGEST_SECRET (una stringa lunga e casuale, la stessa del segreto su GitHub)
//                 RESEND_API_KEY, MAIL_FROM, ADMIN_EMAIL, ADMIN_URL (gli stessi degli altri avvisi)
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già disponibili nelle Edge Functions.

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { resendSender } from '../stripe-webhook/notify.js';
import { runDigest } from './handler.js';

const secret = Deno.env.get('DIGEST_SECRET') ?? '';
const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
const mailFrom = Deno.env.get('MAIL_FROM') ?? '';
const adminEmail = Deno.env.get('ADMIN_EMAIL') ?? '';
const adminUrl = Deno.env.get('ADMIN_URL') ?? '';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
);

const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};

// confronto a tempo costante, per non far indovinare il segreto un carattere alla volta
function same(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return Response.json({ error: 'Metodo non consentito' }, { status: 405 });
  if (secret.length < 24 || !same(req.headers.get('x-digest-secret') ?? '', secret)) {
    return Response.json({ error: 'non autorizzato' }, { status: 401 });
  }
  const send = resendKey && mailFrom && adminEmail ? resendSender(resendKey, mailFrom, adminEmail) : null;
  try {
    const result = await runDigest(rpc, send, adminUrl);
    console.log('daily-digest:', JSON.stringify(result));
    return Response.json({ ok: true, result });
  } catch (err) {
    console.error('daily-digest non riuscito:', (err as Error).message);
    return Response.json({ ok: false }, { status: 502 });
  }
});
