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
//   { action: 'search', lat, lng, radius_km: 5…100, query: 'pizzeria', deep: false, zone: 'Ravenna RA' }
//        -> attività NUOVE salvate + statistiche
//   { action: 'recheck', id: '<uuid attività>' }   -> ricontrolla il sito (1 chiamata Place Details) e aggiorna l'attività
// Le attività già salvate o scartate di recente non si richiedono a Google (prospects_known): costano zero.
// Le nuove da contattare si salvano con prospects_upsert, le scartate con prospects_mark_seen, e ogni ricerca
// finisce nello storico (prospect_searches). Tutto con il login dell'admin (valgono le regole RLS).

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { geocode, recheckPlace, searchProspects } from './handler.js';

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
  const deps = {
    fetch, apiKey, now: new Date(),
    known: async (ids: string[], c: { lat: number; lng: number }, radiusKm: number) => {
      const { data, error } = await supabase.rpc('prospects_known', { p_ids: ids, p_lat: c.lat, p_lng: c.lng, p_radius_km: radiusKm });
      if (error) throw new Error('Database: ' + error.message);
      return (data ?? []) as string[];
    },
  };

  try {
    if (body.action === 'geocode') {
      const r = await geocode(body.query, deps);
      return Response.json(r, { status: r.ok ? 200 : r.status, headers });
    }
    if (body.action === 'recheck') {
      const id = typeof body.id === 'string' && /^[0-9a-f-]{36}$/i.test(body.id) ? body.id : '';
      const { data: p, error: pErr } = await supabase.from('prospects').select('id, place_id, kind, status').eq('id', id).maybeSingle();
      if (pErr || !p) return Response.json({ ok: false, error: 'Attività non trovata.' }, { status: 404, headers });
      const r = await recheckPlace(p.place_id, deps);
      if (!r.ok) return Response.json(r, { status: r.status, headers });
      const bad = ['nessun_sito', 'solo_social', 'sito_vecchio'].includes(r.kind as string);
      const patch: Record<string, unknown> = { website: r.website, checked_at: new Date().toISOString(), site_issues: r.site_issues };
      let esito = 'ancora_senza';
      if (r.closed) { patch.status = 'non_interessato'; patch.follow_up_on = null; esito = 'chiusa'; }
      else if (bad) { patch.kind = r.kind; patch.site_score = r.site_score; patch.site_ok_now = false; }
      else if (r.kind === 'sito_ok') { patch.site_ok_now = true; patch.site_score = r.site_score; patch.site_issues = ['ora ha un sito a posto']; esito = 'sito_ok'; }
      else { esito = 'non_controllato'; }
      const { data: upd, error: uErr } = await supabase.from('prospects').update(patch).eq('id', id).select().single();
      if (uErr) throw new Error('Database: ' + uErr.message);
      return Response.json({ ok: true, esito, prospect: upd }, { headers });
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
    if (r.seen.length) {
      const { error } = await supabase.rpc('prospects_mark_seen', { p_rows: r.seen });
      if (error) console.error('prospect-search scartate', error.message);   // non blocca: al massimo si ricontrollano
    }
    const { error: histErr } = await supabase.from('prospect_searches').insert({
      zone: typeof body.zone === 'string' ? body.zone.slice(0, 200) : null,
      lat: r.center.lat, lng: r.center.lng, radius_km: r.radius_km, query: r.query, deep: body.deep === true,
      calls_paid: r.stats.chiamate, calls_free: r.stats.gratuite, in_radius: r.stats.in_raggio,
      saved: saved.length, known: r.stats.gia_note, zone_full: r.stats.limite,
    });
    if (histErr) console.error('prospect-search storico', histErr.message);
    console.log('prospect-search', r.query, r.radius_km, JSON.stringify(r.stats));
    return Response.json({ ok: true, query: r.query, center: r.center, radius_km: r.radius_km, stats: r.stats, prospects: saved }, { headers });
  } catch (err) {
    console.error('prospect-search', (err as Error).message);
    return Response.json({ ok: false, error: (err as Error).message }, { status: 502, headers });
  }
});
