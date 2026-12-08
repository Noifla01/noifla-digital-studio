// Noifla Digital Studio · ricerca clienti in zona (Supabase Edge Function, Deno).
//
// La chiama la pagina ricerca.html con il login dell'admin.
// Pubblicazione:  supabase functions deploy prospect-search
//   (il controllo del login Supabase resta ATTIVO: senza sessione la richiesta è rifiutata)
// Segreti:        GOOGLE_MAPS_API_KEY=...   (Google Cloud → Places API (New); vedi supabase/README.md)
//                 ALLOWED_ORIGINS=https://noifla-digital-studio.pages.dev (facoltativo, separati da virgola)
// In locale la chiave va in supabase/functions/.env (mai nel repository).
//
// Corpo della richiesta:
//   { action: 'geocode', query: 'Ravenna' }                                  -> { lat, lng, label }
//   { action: 'search', lat, lng, radius_km: 5…100, query: 'pizzeria', deep: false } -> attività salvate + statistiche
// Le attività trovate si salvano con prospects_upsert usando il login dell'admin (valgono le regole RLS).

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { geocode, searchProspects } from './handler.js';

const apiKey = Deno.env.get('GOOGLE_MAPS_API_KEY') ?? '';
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

  if (!apiKey) {
    return Response.json({ error: 'Manca la chiave Google Maps (GOOGLE_MAPS_API_KEY): vedi supabase/README.md.' }, { status: 500, headers });
  }

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* corpo non valido */ }
  const deps = { fetch, apiKey, now: new Date() };

  try {
    if (body.action === 'geocode') {
      const r = await geocode(body.query, deps);
      return Response.json(r, { status: r.ok ? 200 : r.status, headers });
    }
    if (body.action !== 'search') return Response.json({ error: 'Azione non valida' }, { status: 400, headers });

    const r = await searchProspects(body, deps);
    if (!r.ok) return Response.json(r, { status: r.status, headers });

    const rows = r.rows.map(({ distance_km: _d, ...row }) => row);
    let saved: unknown[] = [];
    if (rows.length) {
      const { data, error } = await supabase.rpc('prospects_upsert', { p_rows: rows, p_query: r.query });
      if (error) throw new Error('Database: ' + error.message);
      saved = data ?? [];
    }
    console.log('prospect-search', r.query, r.radius_km, JSON.stringify(r.stats));
    return Response.json({ ok: true, query: r.query, center: r.center, radius_km: r.radius_km, stats: r.stats, prospects: saved }, { headers });
  } catch (err) {
    console.error('prospect-search', (err as Error).message);
    return Response.json({ ok: false, error: (err as Error).message }, { status: 502, headers });
  }
});
