// Foto dei ticket dall'area clienti: caricare una foto su una propria richiesta e vedere le foto.
// Logica separata da index.ts per poterla provare senza Deno.

export const BUCKET = 'ticket-photos';
export const MAX_BYTES = 5 * 1024 * 1024;   // come il limite dello spazio
export const MAX_PER_TICKET = 6;            // foto del cliente per richiesta
export const MAX_PER_DAY = 20;              // foto del cliente nelle ultime 24 ore
export const URL_SECONDS = 3600;            // gli indirizzi delle foto valgono un'ora

// tipo vero del file dai primi byte (non dal nome né da quello che dichiara il browser)
export function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', type: 'image/png' };
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: 'webp', type: 'image/webp' };
  return null;
}

const fail = (status, error) => ({ ok: false, status, error });

// deps: getTicket(id), getClient(id), countTicketPhotos(ticketId), countRecent(clientId, sinceIso),
//       put(path, bytes, type), remove(path), insertRow(row), uuid(), now()
export async function uploadPhoto({ clientId, ticketId, bytes }, deps) {
  if (!Number.isInteger(ticketId) || ticketId <= 0) return fail(400, 'Richiesta non valida.');
  if (!bytes || !bytes.length) return fail(400, 'Nessuna foto ricevuta.');
  if (bytes.length > MAX_BYTES) return fail(413, 'La foto è troppo grande (massimo 5 MB).');
  const kind = sniff(bytes);
  if (!kind) return fail(415, 'Si possono allegare solo foto (JPEG, PNG o WebP).');

  const t = await deps.getTicket(ticketId);
  if (!t || t.client_id !== clientId) return fail(404, 'Richiesta non trovata.');
  if (t.status !== 'aperto' && t.status !== 'in_lavorazione') return fail(409, 'La richiesta è chiusa: per altre foto apri una nuova richiesta.');
  const c = await deps.getClient(clientId);
  if (!c || c.subscription_status === 'scaduto') return fail(403, 'Abbonamento non attivo: contattaci direttamente.');
  if (await deps.countTicketPhotos(ticketId) >= MAX_PER_TICKET) return fail(429, `Puoi allegare al massimo ${MAX_PER_TICKET} foto per richiesta.`);
  const since = new Date(deps.now() - 24 * 3600 * 1000).toISOString();
  if (await deps.countRecent(clientId, since) >= MAX_PER_DAY) return fail(429, `Hai già inviato ${MAX_PER_DAY} foto nelle ultime 24 ore: scrivici su WhatsApp se è urgente.`);

  const path = `${clientId}/${ticketId}/${deps.uuid()}.${kind.ext}`;
  await deps.put(path, bytes, kind.type);
  try {
    await deps.insertRow({ ticket_id: ticketId, path, source: 'cliente', size_bytes: bytes.length });
  } catch (err) {
    try { await deps.remove(path); } catch (_) { /* resta un file orfano: nessun dato esposto */ }
    throw err;
  }
  return { ok: true, path };
}

// deps: photosForClient(clientId) -> [{ id, ticket_id, path, source, created_at }], sign(paths, seconds) -> [{ path, signedUrl }]
export async function listPhotos(clientId, deps) {
  const rows = (await deps.photosForClient(clientId)) || [];
  if (!rows.length) return { ok: true, photos: {} };
  const signed = (await deps.sign(rows.map((r) => r.path), URL_SECONDS)) || [];
  // solo percorso e firma: la pagina ci mette davanti l'indirizzo di Supabase che conosce
  // (dentro la funzione l'indirizzo può essere quello interno, non raggiungibile dal browser)
  const rel = (u) => { const x = new URL(u, 'http://x'); return x.pathname + x.search; };
  const urlOf = Object.fromEntries(signed.filter((s) => s && s.signedUrl).map((s) => [s.path, rel(s.signedUrl)]));
  const photos = {};
  rows.forEach((r) => {
    if (!urlOf[r.path]) return;
    (photos[r.ticket_id] = photos[r.ticket_id] || []).push({ id: r.id, url: urlOf[r.path], source: r.source, created_at: r.created_at });
  });
  return { ok: true, photos };
}
