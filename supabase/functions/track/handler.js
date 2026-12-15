// Noifla Digital Studio · contatore visite: regole pure (provenienza, dispositivo, pagina, robot).
// Usato da index.ts; nessun accesso a rete o database qui dentro.

export const KINDS = ['view', 'preventivo', 'richiesta', 'whatsapp', 'chiama'];

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pagespeed|facebookexternalhit|embedly|monitor|uptime|curl|wget|python|axios|node-fetch/i;
export const isBot = (ua) => !ua || BOT.test(ua);

// «/pacchetto-annuale.html?x=1#top» → «/pacchetto-annuale»; «/index.html» → «/»
export function cleanPath(p) {
  let s = String(p || '/').split(/[?#]/)[0].toLowerCase();
  if (!s.startsWith('/')) s = '/' + s;
  s = s.replace(/\/index(\.html)?$/, '/').replace(/\.html$/, '').replace(/\/{2,}/g, '/');
  if (s.length > 1) s = s.replace(/\/$/, '');
  s = s.replace(/[^a-z0-9/_-]/g, '').slice(0, 120);
  return s || '/';
}

const NAMES = [
  [/(^|\.)google\./, 'Google'], [/(^|\.)bing\.com$/, 'Bing'], [/duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)yahoo\./, 'Yahoo'], [/ecosia\.org$/, 'Ecosia'],
  [/instagram\.com$/, 'Instagram'], [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'],
  [/whatsapp\.(com|net)$|^wa\.me$/, 'WhatsApp'], [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'],
  [/tiktok\.com$/, 'TikTok'], [/linkedin\.com$|^lnkd\.in$/, 'LinkedIn'], [/youtube\.com$|^youtu\.be$/, 'YouTube'],
  [/(^|\.)(gmail|mail\.google)\./, 'Email'], [/outlook\.(live|office)\.com$/, 'Email'],
];
const UTM = { ig: 'Instagram', instagram: 'Instagram', fb: 'Facebook', facebook: 'Facebook', whatsapp: 'WhatsApp', wa: 'WhatsApp',
  google: 'Google', gbp: 'Scheda Google', gmb: 'Scheda Google', tiktok: 'TikTok', email: 'Email', newsletter: 'Email' };

// da dove arriva: «utm_source» se c'è, altrimenti il sito di provenienza.
// «interno» = da un'altra pagina di questo sito (non conta come ingresso).
export function sourceOf(referrer, utm, siteHost) {
  const u = String(utm || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  if (u) return UTM[u] || u.charAt(0).toUpperCase() + u.slice(1);
  let host = '';
  try {
    const r = String(referrer || '');
    if (r.startsWith('android-app://')) host = r.slice(14).split('/')[0];
    else if (r) host = new URL(r).hostname;
  } catch { host = ''; }
  host = host.toLowerCase().replace(/^www\./, '');
  if (!host) return 'Diretto';
  if (siteHost && host === String(siteHost).toLowerCase().replace(/^www\./, '')) return 'interno';
  if (host === 'com.google.android.gm') return 'Email';
  if (/^com\.google\.android\./.test(host)) return 'Google';
  for (const [re, name] of NAMES) if (re.test(host)) return name;
  return host.slice(0, 60);
}

export function deviceOf(width, ua) {
  const w = Number(width) || 0;
  const s = String(ua || '');
  if (/iPad|Tablet/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(s)) return 'telefono';
  if (w && w < 700) return 'telefono';
  return 'computer';
}

// codice anonimo del visitatore per un solo giorno: hash(segreto + giorno + IP + browser), 16 caratteri.
// Il segreto e il giorno cambiano il risultato ogni giorno: non si può ricollegare a una persona.
export async function visitorOf(secret, day, ip, ua) {
  const data = new TextEncoder().encode([secret, day, ip, ua].join('|'));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// controlla e prepara un evento; null se va scartato
export function parseEvent(body, siteHost) {
  if (!body || typeof body !== 'object') return null;
  const kind = String(body.k || '');
  if (!KINDS.includes(kind)) return null;
  return {
    kind,
    path: cleanPath(body.p),
    source: sourceOf(body.r, body.u, siteHost),
    width: Number(body.w) || 0,
  };
}
