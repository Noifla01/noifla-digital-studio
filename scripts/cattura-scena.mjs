// Fotografa la scena 3D vera della home e salva le due immagini ferme che la sostituiscono
// senza JavaScript, con movimento ridotto o senza WebGL:
//   images/scena-mosaico.webp         computer, 1440 × 900
//   images/scena-mosaico-mobile.webp  telefono, 390 × 844 a doppia densità
// Uso: con il sito acceso (npm run dev), `node scripts/cattura-scena.mjs [indirizzo]`.
// Indirizzo predefinito: http://localhost:4321/ . Chrome si cerca da solo, oppure si indica in CHROME.
// Serve Node 22 o più recente (usa il WebSocket di Node per guidare Chrome, senza altre librerie).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as aspetta } from 'node:timers/promises';
import sharp from 'sharp';

const indirizzo = new URL(process.argv[2] ?? 'http://localhost:4321/');
indirizzo.searchParams.set('cattura', '1');

const eseguibile = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p));
if (!eseguibile) throw new Error('Chrome non trovato: indica il percorso con la variabile CHROME.');

const scatti = [
  { file: 'images/scena-mosaico.webp', larghezza: 1440, altezza: 900, densita: 1, telefono: false },
  { file: 'images/scena-mosaico-mobile.webp', larghezza: 390, altezza: 844, densita: 2, telefono: true },
];

const cartella = mkdtempSync(join(tmpdir(), 'noifla-scena-'));
const chrome = spawn(eseguibile, [
  '--headless=new',
  '--hide-scrollbars',
  '--remote-debugging-port=0',
  `--user-data-dir=${cartella}`,
  'about:blank',
], { stdio: 'ignore' });

try {
  // Chrome scrive la porta scelta in DevToolsActivePort
  let porta;
  for (let i = 0; i < 100 && !porta; i++) {
    await aspetta(100);
    try { porta = readFileSync(join(cartella, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* non ancora */ }
  }
  if (!porta) throw new Error('Chrome non ha aperto la porta di controllo.');
  const schede = await (await fetch(`http://127.0.0.1:${porta}/json`)).json();
  const pagina = schede.find((s) => s.type === 'page');

  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
  let n = 0;
  const attese = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && attese.has(m.id)) {
      const { ok, ko } = attese.get(m.id);
      attese.delete(m.id);
      m.error ? ko(new Error(m.error.message)) : ok(m.result);
    }
  };
  const manda = (method, params = {}) => new Promise((ok, ko) => {
    const id = ++n;
    attese.set(id, { ok, ko });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const valuta = async (expression) => (await manda('Runtime.evaluate', { expression, returnByValue: true })).result.value;

  for (const s of scatti) {
    await manda('Emulation.setDeviceMetricsOverride', {
      width: s.larghezza, height: s.altezza, deviceScaleFactor: s.densita, mobile: s.telefono,
    });
    await manda('Page.navigate', { url: indirizzo.href });
    // aspetta che la scena sia pronta, poi lascia che le tessere si posino
    let pronta = false;
    for (let i = 0; i < 300 && !pronta; i++) {
      await aspetta(100);
      pronta = await valuta("document.documentElement.classList.contains('scena-pronta')").catch(() => false);
    }
    if (!pronta) {
      const classi = await valuta('document.documentElement.className');
      throw new Error(`La scena non è partita (classi: ${classi}). Il 3D funziona in questo Chrome?`);
    }
    await aspetta(3000);
    const { data } = await manda('Page.captureScreenshot', { format: 'png' });
    const info = await sharp(Buffer.from(data, 'base64')).webp({ quality: 72 }).toFile(s.file);
    console.log(`${s.file}: ${info.width} × ${info.height}, ${Math.round(info.size / 1024)} KB`);
  }
  ws.close();
} finally {
  chrome.kill();
  await aspetta(500);
  rmSync(cartella, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
