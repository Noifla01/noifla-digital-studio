// Noifla Digital Studio · contatore visite del sito (Supabase Edge Function, Deno).
//
// Le pagine pubbliche (js/main.js) mandano qui ogni pagina vista e le azioni importanti
// (preventivo aperto, richiesta inviata, clic su WhatsApp). Niente cookie, niente IP salvati:
// dal database si leggono solo numeri, nella sezione «Visite» del gestionale.
// Anche i siti dei clienti (js/noifla-visite.js) contano qui: una pagina è accettata se il suo
// dominio è quello del «Sito» di un cliente attivo, e la visita va a quel cliente.
// Pubblicazione:  supabase functions deploy track --no-verify-jwt
//   (--no-verify-jwt perché i visitatori non hanno un login)
// Segreti:        ALLOWED_ORIGINS (le pagine che possono contare visite, separate da virgola)
//                 VISIT_SALT (facoltativo: segreto per il codice anonimo; senza, si usa la chiave del servizio)

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { isBot, parseEvent, deviceOf, visitorOf } from './handler.js';

const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const salt = Deno.env.get('VISIT_SALT') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
);

// a quale cliente appartiene un dominio (null = nessuno); risposte tenute 10 minuti
const hostCache = new Map<string, { id: string | null; at: number }>();
async function clientOf(host: string): Promise<string | null> {
  if (!host) return null;
  const hit = hostCache.get(host);
  if (hit && Date.now() - hit.at < 600_000) return hit.id;
  const { data, error } = await supabase.rpc('client_for_host', { p_host: host });
  if (error) { console.error('track:', error.message); return null; }
  const id = typeof data === 'string' ? data : null;
  if (hostCache.size > 500) hostCache.clear();
  hostCache.set(host, { id, at: Date.now() });
  return id;
}

const dayRome = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  let siteHost = '';
  try { siteHost = new URL(origin).hostname; } catch { /* origine non valida */ }
  const own = allowed.includes(origin);
  const client = own ? null : await clientOf(siteHost);
  const headers = {
    'Access-Control-Allow-Origin': own || client ? origin : (allowed[0] ?? '*'),
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return new Response(null, { status: 405, headers });

  // si contano solo le visite alle pagine di questo sito, e non i robot
  const ua = req.headers.get('user-agent') ?? '';
  if ((!own && !client) || isBot(ua)) return new Response(null, { status: 204, headers });

  let body: unknown = null;
  try { body = JSON.parse((await req.text()).slice(0, 2000)); } catch { /* corpo non valido */ }
  const ev = parseEvent(body, siteHost);
  // le azioni del sito Noifla restano sue; dai clienti si contano visite, chiamate e WhatsApp
  if (!ev || (client && !['view', 'chiama', 'whatsapp'].includes(ev.kind))) return new Response(null, { status: 204, headers });

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || '';
  const visitor = await visitorOf(salt, dayRome.format(new Date()), ip, ua);
  const { error } = await supabase.rpc('site_event_add', {
    p_kind: ev.kind, p_path: ev.path, p_source: ev.source, p_device: deviceOf(ev.width, ua), p_visitor: visitor,
    p_client: client,
  });
  if (error) console.error('track:', error.message);
  return new Response(null, { status: 204, headers });
});
