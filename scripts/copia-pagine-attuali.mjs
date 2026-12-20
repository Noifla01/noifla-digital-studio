// Dopo «astro build»: copia in dist/ le pagine e i file di oggi che Astro non ha ancora rifatto
// (gestionale, area clienti, pagine secondarie, immagini, _headers, robots.txt, sitemap.xml).
// È lo stesso elenco che pubblica oggi Cloudflare. Un file già creato da Astro non viene mai sovrascritto:
// man mano che una pagina passa ad Astro, la sua versione nuova prende il posto di quella vecchia.
import { cp, readdir, access } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const out = new URL('../dist/', import.meta.url);

const pagine = (await readdir(root)).filter((f) => f.endsWith('.html'));
const elenco = [...pagine, 'css', 'js', 'images', 'robots.txt', 'sitemap.xml', '_headers'];
const esiste = (u) => access(u).then(() => true, () => false);

let copiati = 0;
let tenuti = 0;
for (const nome of elenco) {
  const src = new URL(nome, root);
  const dest = new URL(nome, out);
  if (!(await esiste(src))) continue;
  if (await esiste(dest)) {
    if (nome.includes('.')) { tenuti++; continue; }
    // cartella che esiste già in dist/: aggiunge solo i file che mancano
    await cp(src, dest, { recursive: true, force: false, errorOnExist: false });
  } else {
    await cp(src, dest, { recursive: true });
  }
  copiati++;
}
console.log(`pagine attuali: ${copiati} copiate in dist/, ${tenuti} già rifatte con Astro`);
