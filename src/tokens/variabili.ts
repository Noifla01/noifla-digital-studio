// Token di Noifla: un solo file (tokens.json) letto dal CSS (qui) e dallo sfondo liquido (src/three/liquido.ts).
// Da qui escono le variabili CSS in HEX con la versione OKLCH per i browser che la capiscono,
// e i contrasti WCAG mostrati nella pagina /design-system.
import raw from './tokens.json';

export const tokens = raw;
export type NomeColore = keyof typeof raw.colore;

const lineare = (v: number) => {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

/** HEX → OKLCH (Björn Ottosson), arrotondato per il CSS */
export function oklch(hex: string) {
  const [r, g, b] = rgb(hex).map(lineare);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.sqrt(A * A + B * B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return `oklch(${(L * 100).toFixed(2)}% ${C.toFixed(4)} ${C < 0.002 ? 0 : H.toFixed(2)})`;
}

const luminanza = (hex: string) => {
  const [r, g, b] = rgb(hex).map(lineare);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** rapporto di contrasto WCAG 2 tra due colori HEX */
export function contrasto(a: string, b: string) {
  const x = luminanza(a);
  const y = luminanza(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** giudizio per testo normale: AAA ≥ 7, AA ≥ 4.5, «solo grande» ≥ 3 (testo grande e grafica), altrimenti no */
export function giudizio(r: number) {
  if (r >= 7) return 'AAA';
  if (r >= 4.5) return 'AA';
  if (r >= 3) return 'solo grande';
  return 'no';
}

export const hex = (nome: NomeColore) => raw.colore[nome].hex;

/** tutte le variabili CSS, con OKLCH dentro @supports e HEX come base */
export function variabiliCss() {
  const c = Object.entries(raw.colore);
  // le tinte dello sfondo liquido diventano --liquido-0 … --liquido-3 (servono anche al disegno senza WebGL)
  const liquido = raw.liquido.tinte.map((h, i) => [`liquido-${i}`, h] as const);
  const base = [...c.map(([k, v]) => [k, v.hex] as const), ...liquido].map(([k, h]) => `--${k}:${h};`).join('');
  const ok = [...c.map(([k, v]) => [k, v.hex] as const), ...liquido].map(([k, h]) => `--${k}:${oklch(h)};`).join('');
  const t = Object.entries(raw.tipo)
    .map(([k, v]) => `--t-${k}:${v.size};--t-${k}-lh:${v.leading};--t-${k}-tr:${v.tracking};`)
    .join('');
  const sp = raw.spazio.map((s) => `--sp-${s}:${s / 16}rem;`).join('');
  const m = raw.motion;
  const g = raw.griglia;
  const motion =
    `--ease-out-expo:cubic-bezier(${m.easeOutExpo.join(',')});` +
    `--ease-in-out:cubic-bezier(${m.easeInOut.join(',')});` +
    `--dur-micro:${m.micro}ms;--dur-ui:${m.interfaccia}ms;--dur-reveal:${m.reveal}ms;` +
    `--stagger:${m.sfalsamento}ms;--dur-ridotto:${m.ridotto}ms;`;
  const griglia =
    `--margine:${g.margine};--gutter:${g.gutter / 16}rem;--gutter-mobile:${g.gutterMobile / 16}rem;` +
    `--massimo:${g.massimo / 16}rem;--modulo:${raw.modulo / 16}rem;` +
    `--raggio:${raw.raggio.scheda}px;--raggio-piccolo:${raw.raggio.piccolo}px;--raggio-tondo:${raw.raggio.tondo}px;` +
    `--sez-y:${raw.sezione.verticale};` +
    `--grana:${raw.grana};--focus-w:${raw.focus.spessore}px;--focus-o:${raw.focus.offset}px;`;
  return `:root{${base}${t}${sp}${motion}${griglia}}@supports (color:oklch(0% 0 0)){:root{${ok}}}`;
}
