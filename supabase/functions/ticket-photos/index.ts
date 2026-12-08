// Noifla Digital Studio · foto dei ticket per l'area clienti (Supabase Edge Function, Deno).
//
// La chiama l'area clienti (ticket.html) con il codice del link personale del cliente:
//   • JSON { token }                              → foto delle sue richieste, con indirizzi validi un'ora
//   • multipart: token, ticket_id, file (una foto) → la allega a una sua richiesta aperta
// Pubblicazione:  supabase functions deploy ticket-photos --no-verify-jwt
//   (--no-verify-jwt perché il cliente non ha un login: vale solo un codice cliente valido, controllato qui)
// Segreti:        ALLOWED_ORIGINS=https://noifla-digital-studio.pages.dev (facoltativo, separati da virgola)
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già disponibili nelle Edge Functions.
// L'admin non passa di qui: dal gestionale carica e legge le foto con il suo login (regole dello spazio).

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { BUCKET, MAX_BYTES, listPhotos, uploadPhoto } from './handler.js';

const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
);

function cors(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': !allowed.length ? '*' : (allowed.includes(origin) ? origin : allowed[0]),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const deps = {
  getTicket: async (id: number) =>
    must(await supabase.from('tickets').select('id, client_id, status').eq('id', id).maybeSingle(), 'ticket'),
  getClient: async (id: string) =>
    must(await supabase.from('clients').select('id, subscription_status').eq('id', id).maybeSingle(), 'cliente'),
  countTicketPhotos: async (ticketId: number) => {
    const r = await supabase.from('ticket_photos').select('id', { count: 'exact', head: true })
      .eq('ticket_id', ticketId).eq('source', 'cliente');
    if (r.error) throw new Error('conteggio foto: ' + r.error.message);
    return r.count ?? 0;
  },
  countRecent: async (clientId: string, since: string) => {
    const r = await supabase.from('ticket_photos').select('id, tickets!inner(client_id)', { count: 'exact', head: true })
      .eq('tickets.client_id', clientId).eq('source', 'cliente').gte('created_at', since);
    if (r.error) throw new Error('conteggio foto recenti: ' + r.error.message);
    return r.count ?? 0;
  },
  put: async (path: string, bytes: Uint8Array, type: string) => {
    const r = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false });
    if (r.error) throw new Error('caricamento: ' + r.error.message);
  },
  remove: async (path: string) => { await supabase.storage.from(BUCKET).remove([path]); },
  insertRow: async (row: Record<string, unknown>) => { must(await supabase.from('ticket_photos').insert(row), 'foto'); },
  uuid: () => crypto.randomUUID(),
  now: () => Date.now(),
  photosForClient: async (clientId: string) =>
    must(await supabase.from('ticket_photos').select('id, ticket_id, path, source, created_at, tickets!inner(client_id)')
      .eq('tickets.client_id', clientId).order('created_at').limit(300), 'foto'),
  sign: async (paths: string[], seconds: number) =>
    must(await supabase.storage.from(BUCKET).createSignedUrls(paths, seconds), 'indirizzi foto'),
};

Deno.serve(async (req) => {
  const headers = cors(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return Response.json({ error: 'Metodo non consentito' }, { status: 405, headers });

  const multipart = (req.headers.get('content-type') ?? '').startsWith('multipart/form-data');
  if (multipart && Number(req.headers.get('content-length') ?? 0) > MAX_BYTES + 64 * 1024) {
    return Response.json({ error: 'La foto è troppo grande (massimo 5 MB).' }, { status: 413, headers });
  }
  let token = '', ticketId = 0, file: File | null = null;
  try {
    if (multipart) {
      const form = await req.formData();
      token = String(form.get('token') ?? '');
      ticketId = Number(form.get('ticket_id'));
      const f = form.get('file');
      file = f instanceof File ? f : null;
    } else {
      token = String((await req.json()).token ?? '');
    }
  } catch { /* corpo non valido */ }
  if (!/^[0-9a-f]{64}$/.test(token)) return Response.json({ error: 'link non valido' }, { status: 400, headers });

  let clientId = '';
  try {
    const r = await supabase.rpc('portal_client_id', { p_token: token });
    if (r.error || !r.data) throw new Error('link');
    clientId = String(r.data);
  } catch {
    return Response.json({ error: 'link non valido' }, { status: 403, headers });
  }

  try {
    if (!multipart) return Response.json(await listPhotos(clientId, deps), { headers });
    if (!file) return Response.json({ error: 'Nessuna foto ricevuta.' }, { status: 400, headers });
    if (file.size > MAX_BYTES) return Response.json({ error: 'La foto è troppo grande (massimo 5 MB).' }, { status: 413, headers });
    const res = await uploadPhoto({ clientId, ticketId, bytes: new Uint8Array(await file.arrayBuffer()) }, deps);
    if (!res.ok) return Response.json({ error: res.error }, { status: res.status, headers });
    return Response.json(await listPhotos(clientId, deps), { headers });
  } catch (err) {
    console.error('ticket-photos:', (err as Error).message);
    return Response.json({ error: 'Non siamo riusciti a salvare la foto. Riprova tra poco.' }, { status: 500, headers });
  }
});
