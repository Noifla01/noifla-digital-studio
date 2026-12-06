# Noifla Digital Studio — sito

Solo HTML, CSS, JavaScript vanilla e Bootstrap 5 (da CDN). Nessun framework, nessun npm, nessuna build:
i file funzionano così come sono, in locale e su Cloudflare Pages.

```
index.html            la home (tutti i contenuti sono qui, leggibili dai motori di ricerca)
privacy-policy.html   informativa privacy
cookie-policy.html    informativa cookie
css/style.css         stile del sito (variabili in cima al file)
css/legal.css         stile delle pagine legali
js/data.js            settori usati per le anteprime
js/mockups.js         anteprime di siti disegnate su canvas (concept, non lavori di clienti)
js/main.js            animazioni, modale contatto, banner cookie
images/               favicon, icona Apple, immagine Open Graph
robots.txt, sitemap.xml
```

## Anteprima locale
Si può aprire `index.html` con un doppio clic. Per provarlo come online:

```bash
python -m http.server 5500
```

e aprire http://localhost:5500

## Pubblicazione (Cloudflare Pages)
Il codice resta su GitHub; il sito online lo pubblica **Cloudflare Pages** (gratuito, uso commerciale permesso).
GitHub Pages non va usato: le sue regole non lo permettono per siti commerciali.

Impostazioni del progetto su Cloudflare (**Workers & Pages → Create → Pages → Connect to Git**):

| Campo | Valore |
|---|---|
| Production branch | `main` |
| Framework preset | `None` |
| Build command | `mkdir -p public && cp -r *.html css js images robots.txt sitemap.xml _headers public/` |
| Build output directory | `public` |

Il comando copia solo i file del sito: `supabase/`, `README.md` e `.github/` non vengono pubblicati
(su GitHub Pages lo faceva `_config.yml`). Se aggiungi una cartella o un file nuovo da mettere online,
aggiungilo anche al comando.

`_headers` aggiunge le intestazioni di sicurezza (gestionale e area clienti non si aprono dentro altri siti
e non finiscono su Google). Cloudflare toglie `.html` dagli indirizzi: `admin.html` diventa `/admin`.

Ogni push su `main` ripubblica il sito da solo. Ogni altro branch riceve un'anteprima su un indirizzo
`*.pages.dev` separato, utile per provare prima di pubblicare.

## Da completare
- numero WhatsApp reale: `js/main.js` (`WA_NUMBER`) e link nel footer di `index.html`
- P.IVA reale: footer di `index.html` e delle pagine legali
- dominio definitivo: `index.html` (canonical, og:url, og:image, JSON-LD), `robots.txt`, `sitemap.xml`
- campi evidenziati in giallo nelle pagine legali
- quando ci sono siti consegnati: sostituire i concept con screenshot reali

## Gestionale (area riservata)
`admin.html` è il gestionale clienti, ticket e abbonamenti, collegato a Supabase.
`ricerca.html` (link «Ricerca clienti» nel gestionale) trova attività in zona senza sito, con solo i social o con un sito vecchio,
e tiene traccia di contatti e note. Usa Google Maps: serve una chiave, vedi `supabase/README.md` (passo 12).
Il sito pubblico non dipende da Supabase. Istruzioni e stato dei passi: `supabase/README.md`.
