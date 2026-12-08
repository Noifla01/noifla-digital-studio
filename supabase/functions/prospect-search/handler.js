// Ricerca clienti in zona: cerca le attività su Google Maps (Places API, Text Search) e controlla i loro siti.
// Senza dipendenze, così si può provare fuori da Supabase con un fetch finto.
//
// deps:
//   fetch(url, init)   -> fetch vero o finto
//   apiKey             -> chiave Google Maps (segreto GOOGLE_MAPS_API_KEY)
//   now                -> Date (per gli anni del copyright)
//   known(ids, center, radiusKm) -> identificativi già noti (salvati o scartati di recente), facoltativo
//
// Risparmio: per ogni pagina chiede a Google prima solo gli identificativi (Text Search Essentials «IDs Only»,
// gratuita e senza limiti), poi i dettagli a pagamento solo delle attività mai viste:
//   - poche nuove (fino a DETAIL_MAX): una chiamata Place Details per ognuna;
//   - di più: la stessa pagina di nuovo con tutti i campi (una sola chiamata per 20 attività).

const PLACES = 'https://places.googleapis.com/v1/places:searchText';
const DETAILS = 'https://places.googleapis.com/v1/places/';
const ID_FIELDS = 'places.id,nextPageToken';
const DETAIL_FIELDS = 'id,displayName,formattedAddress,location,websiteUri,nationalPhoneNumber,internationalPhoneNumber,' +
  'googleMapsUri,primaryTypeDisplayName,businessStatus,rating,userRatingCount';
const DETAIL_MAX = 2;         // fino a 2 nuove in una pagina: dettagli uno per uno; da 3 in su: la pagina intera
const FIELDS = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.location', 'places.websiteUri',
  'places.nationalPhoneNumber', 'places.internationalPhoneNumber', 'places.googleMapsUri',
  'places.primaryTypeDisplayName', 'places.businessStatus', 'places.rating', 'places.userRatingCount', 'nextPageToken',
].join(',');
export const RADII = [5, 10, 20, 30, 50, 75, 100];
const MAX_PAGES = 3;          // Google dà al massimo 60 risultati (3 pagine da 20) per ricerca
// pagine di Google al massimo per un mestiere: normale = una ricerca (60 risultati);
// «più risultati» = quando una zona arriva a 60 la divide in 4 zone più piccole e cerca in ognuna.
// Le pagine di soli identificativi sono gratuite: si pagano solo i dettagli delle attività nuove (al massimo
// una chiamata per pagina, o DETAIL_MAX con i dettagli uno per uno).
export const CALLS = { normale: 3, ampia: 15 };
const MIN_TILE_KM = 1.5;      // sotto questa misura una zona non si divide più
const SITE_TIMEOUT = 8000;
const MAX_HTML = 1_500_000;
const PARALLEL = 10;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

// il «sito» su Google è in realtà un social
const SOCIAL = ['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'instagr.am', 'tiktok.com', 'linktr.ee', 'linkin.bio',
  'wa.me', 'whatsapp.com', 'youtube.com', 'twitter.com', 'x.com', 'linkedin.com', 'threads.net', 'beacons.ai'];
// il «sito» su Google è una scheda su un portale: per noi l'attività non ha un sito suo
const PORTALS = ['tripadvisor.', 'thefork.', 'justeat.', 'deliveroo.', 'glovoapp.', 'booking.com', 'airbnb.', 'paginegialle.it',
  'paginebianche.it', 'virgilio.it', 'misterimprese.it', 'business.site', 'sites.google.com', 'g.page', 'maps.app.goo.gl',
  'treatwell.', 'uala.', 'miodottore.it', 'subito.it', 'prontopro.it', 'habitissimo.', 'instapro.it', 'cylex.', 'yelp.'];
// domini gratuiti dei costruttori di siti
const FREE_HOSTS = ['altervista.org', 'wixsite.com', 'jimdofree.com', 'jimdosite.com', 'webnode.it', 'webnode.com', 'weebly.com',
  'blogspot.com', 'wordpress.com', 'tripod.com', 'xoom.it', 'interfree.it', 'beepworld.it', 'over-blog.com', 'myblog.it'];

export function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function host(url) {
  try { return new URL(/^https?:\/\//i.test(url) ? url : 'http://' + url).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}
// «tripadvisor.» vale per tutti i paesi (tripadvisor.it, tripadvisor.com…); gli altri valgono anche per i sottodomini
const matches = (h, list) => list.some((d) => d.endsWith('.')
  ? h.startsWith(d) || h.includes('.' + d)
  : h === d || h.endsWith('.' + d));

// Che tipo di «sito» c'è su Google: nessuno, un social, un portale (null = sito vero da controllare).
export function classifyLink(url) {
  if (!url) return { kind: 'nessun_sito', issues: ['nessun sito su Google Maps'] };
  const h = host(url);
  if (!h) return { kind: 'nessun_sito', issues: ['nessun sito su Google Maps'] };
  if (matches(h, SOCIAL)) return { kind: 'solo_social', issues: ['su Google al posto del sito c\'è ' + h] };
  if (matches(h, PORTALS)) return { kind: 'nessun_sito', issues: ['su Google c\'è solo una scheda su ' + h] };
  return null;
}

// Guarda l'HTML della home e dà un punteggio: da 3 punti in su il sito è «vecchio o fatto male».
export function scoreHtml(html, finalUrl, now) {
  const issues = [];
  let score = 0;
  const add = (p, t) => { score += p; issues.push(t); };
  const year = now.getFullYear();
  const h = host(finalUrl);
  const low = html.toLowerCase();
  const head = low.slice(0, 600);
  const text = low.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  let m;

  if (/(domain|dominio)[^<]{0,60}(for sale|in vendita|parked|parcheggiato)|buy this domain|this domain (is|may be) for sale|sedo\.com\/|dan\.com\//.test(low)) {
    add(5, 'il dominio è parcheggiato o in vendita');
  }
  if (/(sito|pagina) [^<]{0,20}in costruzione|under construction|coming soon|sito in manutenzione/.test(text)) {
    add(3, 'sito in costruzione o in manutenzione');
  }
  if (/^http:/i.test(finalUrl)) add(2, 'senza HTTPS (niente lucchetto)');
  if (!/<meta[^>]+name=["']?viewport/i.test(html)) add(3, 'non adatto al telefono');
  if (/\.swf\b|shockwave-flash|application\/x-shockwave/.test(low)) add(3, 'usa Flash');
  if (/<frameset|<frame\s/.test(low)) add(3, 'fatto con i frame');
  if (/<marquee|<blink/.test(low)) add(2, 'testi scorrevoli o lampeggianti');
  if ((low.match(/<font[\s>]/g) || []).length > 3) add(1, 'stile vecchio (tag font)');
  if ((low.match(/<table[\s>]/g) || []).length >= 4 && !/display:\s*(flex|grid)|bootstrap|tailwind/.test(low)) add(1, 'impaginato con le tabelle');
  if (/<!doctype html public/.test(head)) add(1, 'HTML di vecchia generazione');

  const gm = html.match(/<meta[^>]+name=["']?generator["']?[^>]*content=["']([^"']+)/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*name=["']?generator/i);
  const gen = gm ? gm[1].trim() : '';
  const g = gen.toLowerCase();
  if ((m = g.match(/wordpress\s+(\d+)\./)) && +m[1] < 5) add(2, 'WordPress vecchio (' + gen + ')');
  else if ((m = g.match(/joomla!?\s*(\d+)\./)) && +m[1] < 4) add(2, 'Joomla vecchio (' + gen + ')');
  else if ((m = g.match(/drupal\s+(\d+)/)) && +m[1] < 8) add(2, 'Drupal vecchio (' + gen + ')');
  else if (/frontpage|dreamweaver|iweb|adobe muse|microsoft word|netobjects|namo webeditor|serif webplus/.test(g)) add(3, 'fatto con ' + gen);
  if (/jquery[-.]?1\.\d+(\.\d+)?(\.min)?\.js|jquery\/1\.\d/.test(low)) add(1, 'librerie vecchie (jQuery 1)');

  // anno del copyright più recente scritto nella pagina
  let last = 0;
  const re = /(?:©|&copy;|&#169;|copyright)[^<]{0,60}?((?:19|20)\d{2})(?:\s*[-–\/]\s*((?:19|20)\d{2}))?/gi;
  while ((m = re.exec(html))) last = Math.max(last, +m[1], m[2] ? +m[2] : 0);
  if (last && last <= year - 5) add(2, 'copyright fermo al ' + last);
  else if (last && last <= year - 3) add(1, 'copyright fermo al ' + last);

  if (!/<title>\s*[^<\s][^<]*<\/title>/i.test(html)) add(1, 'pagina senza titolo');
  if (!/<meta[^>]+name=["']?description/i.test(html)) add(1, 'senza descrizione per Google');
  if (text.trim().length < 400) add(1, 'home quasi vuota');
  if (matches(h, FREE_HOSTS)) add(2, 'su un dominio gratuito (' + h + ')');

  return { score, issues };
}

async function fetchWithTimeout(fetchImpl, url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetchImpl(url, {
      redirect: 'follow', signal: ctl.signal,
      headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*;q=0.8', 'Accept-Language': 'it-IT,it;q=0.9' },
    });
  } finally { clearTimeout(t); }
}

// Apre la home del sito. kind: 'sito_vecchio' | 'sito_ok' | 'non_controllato'.
export async function checkSite(url, deps) {
  const start = /^https?:\/\//i.test(url) ? url : 'http://' + url;
  let res;
  try {
    res = await fetchWithTimeout(deps.fetch, start, SITE_TIMEOUT);
  } catch (err) {
    const msg = String((err && err.message) || err);
    // indirizzo inesistente, server spento o certificato scaduto: il sito c'è sulla carta ma non si apre
    if (/dns|resolve|not known|enotfound|getaddrinfo|refused|certificate|ssl|tls/i.test(msg)) {
      return { kind: 'sito_vecchio', score: 5, issues: ['il sito non si apre'] };
    }
    return { kind: 'non_controllato', score: null, issues: ['il sito non ha risposto in tempo'] };
  }
  if ([401, 403, 429, 503].includes(res.status)) {
    return { kind: 'non_controllato', score: null, issues: ['il sito blocca i controlli automatici'] };
  }
  if (res.status >= 400) return { kind: 'sito_vecchio', score: 5, issues: ['il sito dà errore ' + res.status] };
  const type = (res.headers && res.headers.get('content-type')) || '';
  if (type && !/html/i.test(type)) return { kind: 'non_controllato', score: null, issues: ['la home non è una pagina web'] };
  let html = '';
  try { html = (await res.text()).slice(0, MAX_HTML); }
  catch { return { kind: 'non_controllato', score: null, issues: ['pagina non leggibile'] }; }
  const r = scoreHtml(html, res.url || start, deps.now || new Date());
  return { kind: r.score >= 3 ? 'sito_vecchio' : 'sito_ok', score: r.score, issues: r.issues };
}

async function places(deps, fields, payload) {
  const res = await deps.fetch(PLACES, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': deps.apiKey, 'X-Goog-FieldMask': fields },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('Google Maps: ' + ((data.error && data.error.message) || 'HTTP ' + res.status));
  return data;
}

// dettagli di una sola attività (Place Details), nello stesso formato dei risultati di Text Search
async function details(deps, id) {
  const res = await deps.fetch(DETAILS + encodeURIComponent(id) + '?languageCode=it&regionCode=IT', {
    headers: { 'X-Goog-Api-Key': deps.apiKey, 'X-Goog-FieldMask': DETAIL_FIELDS },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('Google Maps: ' + ((data.error && data.error.message) || 'HTTP ' + res.status));
  return data;
}

// Coordinate di una zona scritta a mano (es. «Ravenna», «Lugo RA», «via Roma 1, Faenza»).
export async function geocode(query, deps) {
  const q = String(query || '').trim().slice(0, 160);
  if (q.length < 2) return { ok: false, status: 400, error: 'Scrivi una città o un indirizzo.' };
  const data = await places(deps, 'places.location,places.formattedAddress',
    { textQuery: q, languageCode: 'it', regionCode: 'IT', pageSize: 1 });
  const p = data.places && data.places[0];
  if (!p || !p.location) return { ok: false, status: 404, error: 'Zona non trovata: prova con città e provincia.' };
  return { ok: true, lat: p.location.latitude, lng: p.location.longitude, label: p.formattedAddress || q };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

// Rettangolo che contiene il cerchio (Google accetta solo rettangoli come limite rigido della zona).
export function boxAround(c, radiusKm) {
  const dLat = radiusKm / 111.32;
  const dLng = radiusKm / (111.32 * Math.max(Math.cos(c.lat * Math.PI / 180), 0.01));
  return { low: { latitude: c.lat - dLat, longitude: c.lng - dLng }, high: { latitude: c.lat + dLat, longitude: c.lng + dLng } };
}
function splitBox(b) {
  const mLat = (b.low.latitude + b.high.latitude) / 2, mLng = (b.low.longitude + b.high.longitude) / 2;
  return [
    { low: { latitude: b.low.latitude, longitude: b.low.longitude }, high: { latitude: mLat, longitude: mLng } },
    { low: { latitude: b.low.latitude, longitude: mLng }, high: { latitude: mLat, longitude: b.high.longitude } },
    { low: { latitude: mLat, longitude: b.low.longitude }, high: { latitude: b.high.latitude, longitude: mLng } },
    { low: { latitude: mLat, longitude: mLng }, high: { latitude: b.high.latitude, longitude: b.high.longitude } },
  ];
}
// il punto del rettangolo più vicino al centro: se è fuori dal raggio, la zona non serve
function touchesCircle(b, c, radiusKm) {
  const lat = Math.min(Math.max(c.lat, b.low.latitude), b.high.latitude);
  const lng = Math.min(Math.max(c.lng, b.low.longitude), b.high.longitude);
  return km(c, { lat, lng }) <= radiusKm;
}
const boxKm = (b) => (b.high.latitude - b.low.latitude) * 111.32;

// Cerca un tipo di attività intorno a un punto e tiene solo quelle senza sito, solo social o con sito vecchio.
export async function searchProspects(input, deps) {
  const center = { lat: Number(input.lat), lng: Number(input.lng) };
  const radius = Number(input.radius_km);
  const query = String(input.query || '').trim().slice(0, 120);
  if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng) || Math.abs(center.lat) > 90 || Math.abs(center.lng) > 180) {
    return { ok: false, status: 400, error: 'Zona non valida.' };
  }
  if (!RADII.includes(radius)) return { ok: false, status: 400, error: 'Raggio non valido.' };
  if (query.length < 2) return { ok: false, status: 400, error: 'Scrivi che tipo di attività cercare.' };

  const deep = input.deep === true;
  const maxCalls = deep ? CALLS.ampia : CALLS.normale;

  // Google dà al massimo 60 attività per zona: con «più risultati» una zona piena si divide in 4 e si cerca in ognuna
  const found = [];
  const queue = [boxAround(center, radius)];
  const knownIds = new Set();
  let pages = 0, paid = 0, full = false;
  const isNew = (id) => id && !knownIds.has(id) && !found.some((p) => p.id === id);
  while (queue.length && pages < maxCalls) {
    const box = queue.shift();
    let token = '', got = 0;
    for (let page = 0; page < MAX_PAGES && pages < maxCalls; page++) {
      const payload = { textQuery: query, languageCode: 'it', regionCode: 'IT', pageSize: 20, locationRestriction: { rectangle: box } };
      if (token) payload.pageToken = token;
      pages++;
      // 1. solo gli identificativi: gratis
      const ids = await places(deps, ID_FIELDS, payload);
      const list = (ids.places || []).map((p) => p.id).filter(Boolean);
      got += list.length;
      // 2. quali sono già noti (salvati o scartati di recente)
      const fresh = list.filter((id) => !knownIds.has(id));
      if (fresh.length && deps.known) (await deps.known(fresh, center, radius)).forEach((id) => knownIds.add(id));
      const unknown = list.filter(isNew);
      // 3. dettagli a pagamento solo delle nuove
      if (unknown.length > DETAIL_MAX) {
        paid++;
        let rich = null;
        try { rich = await places(deps, FIELDS, payload); } catch (_) { rich = null; }
        const want = new Set(unknown);
        if (rich) (rich.places || []).forEach((p) => { if (want.has(p.id)) { found.push(p); want.delete(p.id); } });
        // la pagina ripetuta non le ha date tutte: le ultime (poche) una per una
        for (const id of [...want].slice(0, DETAIL_MAX)) { paid++; found.push(await details(deps, id)); }
      } else {
        for (const id of unknown) { paid++; found.push(await details(deps, id)); }
      }
      token = ids.nextPageToken || '';
      if (!token) break;
    }
    if (got >= MAX_PAGES * 20 || token) {   // zona piena (o finita a metà): ci sono altre attività che Google non ha dato
      if (deep && boxKm(box) / 2 >= MIN_TILE_KM) splitBox(box).filter((b) => touchesCircle(b, center, radius)).forEach((b) => queue.push(b));
      else full = true;
    }
  }
  if (queue.length) full = true;   // zone rimaste da cercare: finite le pagine previste

  // dentro il raggio, non chiuse per sempre, senza doppioni; le altre si ricordano come scartate
  const seen = new Set();
  const inside = [];
  const discarded = [];
  for (const p of found) {
    if (!p || !p.id || seen.has(p.id) || !p.location) continue;
    seen.add(p.id);
    const pos = { lat: p.location.latitude, lng: p.location.longitude };
    if (p.businessStatus === 'CLOSED_PERMANENTLY') { discarded.push({ place_id: p.id, kind: 'chiusa' }); continue; }
    const d = km(center, pos);
    if (d <= radius) inside.push({ p, pos, d });
    else discarded.push({ place_id: p.id, kind: 'fuori_raggio', lat: pos.lat, lng: pos.lng });
  }

  const rows = await pool(inside, PARALLEL, async ({ p, pos, d }) => {
    const base = {
      place_id: p.id,
      name: (p.displayName && p.displayName.text) || '',
      category: (p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || null,
      address: p.formattedAddress || null,
      phone: p.nationalPhoneNumber || p.internationalPhoneNumber || null,
      website: p.websiteUri || null,
      maps_url: p.googleMapsUri || null,
      lat: pos.lat, lng: pos.lng,
      rating: p.rating ?? null, reviews: p.userRatingCount ?? null,
      distance_km: Math.round(d * 10) / 10,
    };
    const link = classifyLink(p.websiteUri);
    if (link) return { ...base, kind: link.kind, site_score: null, site_issues: link.issues };
    const s = await checkSite(p.websiteUri, deps);
    return { ...base, kind: s.kind, site_score: s.score, site_issues: s.issues };
  });

  const keep = rows.filter((r) => ['nessun_sito', 'solo_social', 'sito_vecchio'].includes(r.kind));
  rows.filter((r) => r.kind === 'sito_ok' || r.kind === 'non_controllato').forEach((r) => discarded.push({ place_id: r.place_id, kind: r.kind }));
  return {
    ok: true,
    query,
    center,
    radius_km: radius,
    stats: {
      chiamate: paid,              // a pagamento
      gratuite: pages,             // pagine di soli identificativi
      gia_note: knownIds.size,     // attività già salvate o scartate di recente: saltate
      google: seen.size,
      in_raggio: inside.length,
      sito_ok: rows.filter((r) => r.kind === 'sito_ok').length,
      non_controllati: rows.filter((r) => r.kind === 'non_controllato').length,
      tenute: keep.length,
      limite: full,
    },
    rows: keep,
    seen: discarded,
  };
}

// «Ricontrolla»: un'attività già salvata ha messo un sito nel frattempo? Una chiamata Place Details e il controllo del sito.
export async function recheckPlace(placeId, deps) {
  if (!placeId) return { ok: false, status: 400, error: 'Attività non valida.' };
  const p = await details(deps, placeId);
  const website = p.websiteUri || null;
  if (p.businessStatus === 'CLOSED_PERMANENTLY') {
    return { ok: true, closed: true, kind: null, website, site_score: null, site_issues: ['su Google risulta chiusa per sempre'] };
  }
  const link = classifyLink(website);
  if (link) return { ok: true, closed: false, kind: link.kind, website, site_score: null, site_issues: link.issues };
  const s = await checkSite(website, deps);
  return { ok: true, closed: false, kind: s.kind, website, site_score: s.score, site_issues: s.issues };
}
