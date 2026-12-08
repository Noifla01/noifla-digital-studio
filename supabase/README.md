# Gestionale Noifla · backend su Supabase

Il sito pubblico resta statico su Cloudflare Pages. Il gestionale (`admin.html`) e l'area clienti (`ticket.html`)
sono pagine statiche in più che leggono e scrivono su Supabase: database Postgres, login e regole di accesso (RLS) nel database.
Questa cartella non viene pubblicata online (vedi il comando di build nel `README.md` principale).

> **Dal 7 dicembre 2026 il metodo principale è di nuovo Stripe** (carta o addebito SEPA, vedi il passo 13).
> Il **bonifico periodico** (passo 10) resta come alternativa per chi lo chiede: ogni cliente ha il suo metodo nella scheda.
> Prima di partire servono le funzioni `stripe-webhook`, `stripe-checkout`, `apply-loyalty-price` e `annual-package`.

```
supabase/
  migrations/20261120000000_gestionale.sql      schema, vista dashboard, funzioni, permessi
  migrations/20261120010000_portale_clienti.sql funzioni dell'area clienti (link personale)
  migrations/20261120020000_stripe.sql          funzioni per gli eventi Stripe
  migrations/20261120030000_avvisi_36_mesi.sql  coda degli avvisi email per i 36 mesi
  migrations/20261121000000_modifiche_dal_pagamento.sql  modifiche incluse contate dall'ultimo pagamento
  migrations/20261121010000_avvisi_ticket.sql   coda delle email per le nuove richieste dei clienti
  migrations/20261126000000_porta_un_amico.sql  promo «Porta un amico»: codici amico e mesi gratis
  migrations/20261127000000_pacchetto_annuale.sql  pacchetto annuale 12+2: fattura anticipata e credito di 14 canoni
  migrations/20261204000000_bonifici.sql        incasso con bonifico periodico: copertura, ritardi, mesi gratis, pacchetto
  migrations/20261206000000_pacchetto_scontato_restyling.sql  pacchetto annuale a prezzo fisso scontato, restyling dopo 36 mesi
  migrations/20261207000000_ricerca_clienti.sql attività trovate in zona: contatti, note, ricontatti
  migrations/20261208000000_stripe_principale.sql  Stripe metodo principale: metodo per cliente, link di pagamento
  migrations/20261209000000_ricerca_risparmio.sql  ricerca clienti a risparmio: attività già viste e storico ricerche
  migrations/20261210000000_ricerca_contatti.sql   ricerca clienti: esito chiamate, tentativi, richiami nell'email, collegamento al cliente
  migrations/20261211000000_ricerca_cliente_auto.sql  ricerca clienti: chi diventa «Cliente» entra da solo in Clienti e ticket
  migrations/20261212000000_metodo_da_scegliere.sql   metodo di pagamento vuoto («Da scegliere») per i clienti arrivati dalla ricerca
  migrations/20261213000000_metodi_bonifico_regalo.sql  metodi di pagamento: bonifico periodico, ordinario o istantaneo; sito in regalo
  migrations/20261214000000_contanti.sql         contanti, solo per il pacchetto annuale (gestionale e area clienti)
  functions/daily-digest/                       email del mattino: bonifici in ritardo, pacchetti in scadenza, 36 mesi
  functions/stripe-webhook/                     riceve i webhook Stripe e manda gli avvisi email
  functions/stripe-checkout/                    link di pagamento Stripe (abbonamento) e link della fattura non pagata
  functions/apply-loyalty-price/                applica la tariffa ridotta su Stripe e nel database
  functions/ticket-notify/                      email all'admin per ogni nuova richiesta di un cliente
  functions/annual-package/                     crea o annulla la fattura Stripe del pacchetto annuale
  functions/prospect-search/                    ricerca clienti: attività in zona da Google Maps e controllo dei siti
admin.html, css/admin.css, js/admin.js          gestionale
ticket.html, js/ticket.js                       area clienti: richieste e storico
ricerca.html, js/ricerca.js                     ricerca clienti in zona (stesso login del gestionale)
js/supabase-config.js                           URL e chiave anon del progetto (usato da entrambe)
```

## Stato dei passi
1. **Schema del database**: fatto
2. **Area admin** (`admin.html`): fatto
3. **Area clienti** con link personale (`ticket.html`): fatto
4. **Webhook Stripe** (`functions/stripe-webhook`): fatto
5. **Tariffa ridotta su Stripe** dopo 36 mensilità ed **email di avviso**: fatto
6. **Modifiche incluse azzerate a ogni pagamento**: fatto
7. **Email per ogni nuova richiesta** del cliente: fatto
8. **Promo «Porta un amico»** con mesi gratis accreditati su Stripe: fatto
9. **Pacchetto annuale 12+2** con fattura anticipata e credito su Stripe: fatto
10. **Bonifico periodico al posto di Stripe**, con email del mattino: fatto
11. **Pacchetto annuale scontato** (niente più mesi in regalo) e **restyling incluso dopo 36 mesi**: fatto
12. **Ricerca clienti in zona** (`ricerca.html`, `functions/prospect-search`): fatto, serve la chiave Google Maps
13. **Stripe di nuovo metodo principale** (carta + SEPA), con link di pagamento dal gestionale: fatto

## Messa in funzione (passi 1, 2 e 3)

### 1. Crea il progetto
- Su [supabase.com](https://supabase.com) crea un progetto nella regione **Central EU (Frankfurt)**.
- Piano gratuito: il progetto va in pausa dopo 7 giorni senza attività.
  Prima di incassare davvero con Stripe conviene il piano Pro, così i webhook trovano sempre il database attivo.
- **Tenerlo attivo con il piano gratuito**: il workflow `.github/workflows/supabase-keepalive.yml` fa una lettura
  leggera sul database ogni 3 giorni. Per attivarlo, su GitHub: **Settings → Secrets and variables → Actions →
  Variables** e crea `SUPABASE_URL` (https://<progetto>.supabase.co) e `SUPABASE_ANON_KEY` (la chiave anon, pubblica).
  Provalo da **Actions → Supabase sempre attivo → Run workflow**.
  - Se il progetto è in pausa il controllo fallisce e GitHub ti manda un'email: riattivalo dalla dashboard di Supabase.
  - GitHub sospende i controlli programmati dopo 60 giorni senza modifiche al repository (ti avvisa per email):
    basta riattivarlo dalla scheda Actions.

### 2. Crea il database
- Apri **SQL Editor → New query** ed esegui, nell'ordine, i file di `migrations/`:
  `20261120000000_gestionale.sql`, `20261120010000_portale_clienti.sql`, `20261120020000_stripe.sql`,
  `20261120030000_avvisi_36_mesi.sql`, `20261121000000_modifiche_dal_pagamento.sql`,
  `20261121010000_avvisi_ticket.sql`, `20261126000000_porta_un_amico.sql`, `20261127000000_pacchetto_annuale.sql`,
  `20261204000000_bonifici.sql`, `20261206000000_pacchetto_scontato_restyling.sql`, `20261207000000_ricerca_clienti.sql`.
- In alternativa, con la Supabase CLI: `supabase link` e poi `supabase db push`.

### 3. Crea il tuo utente admin
- **Authentication → Users → Add user**: inserisci la tua email e una password lunga.
- **Authentication → Sign In / Providers**: disattiva **Allow new users to sign up**.
  Così nessuno può registrarsi da solo.
- Nell'editor SQL, con la tua email:
  ```sql
  insert into public.admins (user_id)
  select id from auth.users where email = 'la-tua-email@esempio.it';
  ```

### 4. Collega la pagina
- **Project Settings → API**: copia **Project URL** e la chiave **anon public**.
- Incollale in `js/supabase-config.js`.
  La chiave anon è pubblica per progetto: senza login admin il database non restituisce nulla.
  **Non usare mai la chiave `service_role` nella pagina.**
- In **Authentication → URL Configuration** imposta come Site URL l'indirizzo del sito,
  per esempio `https://noifla-digital-studio.pages.dev/` (o il dominio definitivo).

### 5. Entra
Apri `admin.html` sul sito (o in locale con `python -m http.server 5500`) e accedi.

### 6. Dai il link ai clienti
Nella scheda del cliente premi **Genera link ticket** e copia il link: si vede una volta sola.
Mandalo al cliente (WhatsApp o email) e chiedigli di salvarlo tra i preferiti.
Se il link finisce nelle mani sbagliate, premi **Rigenera link ticket**: il vecchio smette subito di funzionare.

## Collegare Stripe (passo 4)
Prova tutto prima in **modalità test** di Stripe, poi ripeti con le chiavi live.

1. **Installa la Supabase CLI**: è uno strumento da riga di comando, non entra nel sito.
   Su Windows: `scoop install supabase`, oppure `npx supabase` se hai Node.
   Poi esegui `supabase login` e `supabase link --project-ref <id-progetto>`.
2. **Pubblica la funzione** dalla cartella del repo:
   ```bash
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
   `--no-verify-jwt` serve perché Stripe non ha un login Supabase: ogni richiesta è verificata con la firma Stripe.
3. **Crea il webhook su Stripe**: Developers → Webhooks → Add endpoint.
   - URL: `https://<id-progetto>.supabase.co/functions/v1/stripe-webhook`
   - Eventi: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`
4. **Inserisci i segreti** in Supabase: la chiave segreta Stripe e il «Signing secret» del webhook appena creato.
   ```bash
   supabase secrets set STRIPE_SECRET_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_...
   ```
5. **Collega ogni cliente**: nella scheda del cliente inserisci il **customer ID** (`cus_…`) e il **subscription ID** (`sub_…`).
   Se un pagamento arriva prima che tu li abbia inseriti, non va perso:
   - la dashboard mostra l'avviso «pagamenti non collegati»;
   - appena inserisci il customer ID, i pagamenti vengono collegati e conteggiati.
6. **Prova**: dalla pagina del webhook su Stripe usa «Send test event», oppure crea un abbonamento di prova.
   - L'esito di ogni evento si legge in Supabase → Edge Functions → stripe-webhook → Logs.
   - In alternativa, con la Stripe CLI: `stripe trigger invoice.paid`.

### Cosa fa ogni evento
| Evento | Effetto |
|---|---|
| `checkout.session.completed` | Il cliente ha pagato dal link del gestionale: customer e abbonamento si collegano da soli alla scheda (`noifla_client_id`). |
| `invoice.paid` | Registra il pagamento. Se è un rinnovo o la prima fattura di un abbonamento con importo, aggiunge **+1 mensilità** (una sola volta per fattura). Il cliente torna «Attivo». |
| `invoice.payment_failed` | Il pagamento risulta «Fallito» e il cliente passa a «In rinnovo». Se la fattura era già pagata, l'evento viene ignorato. |
| `customer.subscription.updated` | Aggiorna lo stato: active diventa Attivo; past_due, unpaid o paused diventano In rinnovo; canceled diventa Scaduto. Copia anche il prezzo attuale come tariffa. |
| `customer.subscription.deleted` | Il cliente passa a «Scaduto». |

**Non contano come mensilità:**
- conguagli per cambio piano;
- fatture a 0€;
- extra una tantum, come la targhetta da 25€ o il rifacimento.

Se lo stesso evento arriva due volte (Stripe a volte lo rinvia), il secondo viene ignorato.

## Tariffa ridotta su Stripe ed email (passo 5)

### Prezzi ridotti su Stripe
1. Su Stripe, nei due prodotti, crea i prezzi ricorrenti ridotti: **Completo 29€** e **Base 24€**,
   con lo stesso intervallo degli abbonamenti attuali (mensile).
2. Copia i due ID `price_…` e inseriscili come segreti, insieme all'indirizzo del sito:
   ```bash
   supabase secrets set STRIPE_PRICE_COMPLETO_RIDOTTO=price_... STRIPE_PRICE_BASE_RIDOTTO=price_... ALLOWED_ORIGINS=https://noifla-digital-studio.pages.dev
   ```
3. Pubblica la funzione. Qui il controllo del login resta attivo: solo l'admin può chiamarla.
   ```bash
   supabase functions deploy apply-loyalty-price
   ```

Cosa succede quando premi **Applica** nella scheda di un cliente con 36 mensilità:
- la funzione controlla di nuovo che tu sia admin e che il cliente sia davvero «da applicare»;
- su Stripe cambia il prezzo dell'abbonamento, senza conguaglio: il nuovo importo parte dalla prossima fattura;
- nel database registra la nuova tariffa e annota il cambio nel registro del cliente;
- se il database rifiuta dopo il cambio su Stripe, rimette su Stripe il prezzo di prima;
- se il cliente non ha un abbonamento Stripe collegato, cambia solo il gestionale;
- se la funzione non è ancora pubblicata, il gestionale propone di registrare la tariffa solo nel database.
  In quel caso su Stripe va cambiata a mano.

### Email di avviso (facoltative)
Dopo ogni pagamento ricevuto da Stripe arriva un'email se un cliente:
- ha raggiunto la **34ª mensilità** («mancano 2 rate»);
- oppure ha raggiunto la **36ª** («tariffa da ridurre»).

Ogni fase si segnala una volta sola per cliente. I clienti scaduti non generano avvisi.
Se un invio fallisce, il cliente resta in coda e parte al pagamento successivo.

Per attivarle:
1. Crea un account su [resend.com](https://resend.com). Il piano gratuito arriva a 3.000 email al mese.
2. Verifica il dominio da cui inviare e crea una chiave API.
3. Imposta i segreti e ripubblica il webhook:
   ```bash
   supabase secrets set RESEND_API_KEY=re_... MAIL_FROM="Gestionale Noifla <avvisi@tuodominio.it>" ADMIN_EMAIL=tua@email.it ADMIN_URL=https://noifla-digital-studio.pages.dev/admin
   ```
   ```bash
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```

Senza questi segreti le email non partono, ma badge e avvisi nella dashboard funzionano lo stesso.

### Email per ogni nuova richiesta del cliente
Quando un cliente invia una richiesta dall'area clienti ti arriva un'email con attività, tipo di richiesta,
titolo, descrizione, referente, telefono e modifiche incluse già usate.
Usa gli stessi segreti delle email di avviso (`RESEND_API_KEY`, `MAIL_FROM`, `ADMIN_EMAIL`, `ADMIN_URL`).
Pubblica la funzione:
```bash
supabase functions deploy ticket-notify --no-verify-jwt
```
- La pagina passa alla funzione solo il codice del link: la funzione lo verifica e legge dal database
  le richieste non ancora segnalate. Un estraneo senza un link valido non può far partire email.
- Un'email per richiesta, una volta sola. Se l'invio fallisce, la richiesta resta in coda e parte
  alla richiesta successiva di un qualsiasi cliente. Le richieste inserite da te nel gestionale non generano email.
- Per la notifica sul telefono basta l'app Gmail (o della tua casella) con le notifiche attive.

### Foto nei ticket
Migrazione `20261218000000_foto_ticket.sql`: spazio privato `ticket-photos` (solo JPEG, PNG, WebP, massimo 5 MB)
e tabella `ticket_photos`. Il cliente allega fino a 6 foto per richiesta aperta (massimo 20 in 24 ore), tu dal
gestionale fino a 12 per ticket e puoi eliminarle. Il browser rimpicciolisce le foto (lato lungo 1600 px, JPEG):
pesano circa 20–300 KB, quindi il GB gratuito di Supabase basta per migliaia di foto.
Pubblica la funzione dell'area clienti:
```bash
supabase functions deploy ticket-photos --no-verify-jwt
```
- La funzione accetta solo un codice cliente valido, solo richieste di quel cliente, e controlla il tipo vero del file.
- Le foto non sono pubbliche: si vedono con indirizzi firmati che valgono un'ora.
- Online la CSP delle pagine ammette già le immagini da `https://*.supabase.co`; `http://127.0.0.1:54321` in `img-src`
  serve solo in locale (vedi i controlli alla messa online).

## Promo «Porta un amico» (passo 8)
Regolamento pubblico: `porta-un-amico.html`. Per attivarla:
1. Esegui `migrations/20261126000000_porta_un_amico.sql` (dopo le altre).
   Ogni cliente, anche quelli già presenti, riceve un **codice amico** di 6 caratteri.
2. Ripubblica il webhook, che ora accredita anche i mesi gratis:
   ```bash
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
   Non servono segreti nuovi: usa la stessa `STRIPE_SECRET_KEY`.

Come si usa:
- Il nuovo cliente scrive il codice amico nel modulo del sito: arriva nel messaggio WhatsApp.
  Il link che il cliente gira all'amico dall'area clienti (`?amico=CODICE`) lo precompila.
- Nella scheda del nuovo cliente, campo **Presentato da (codice amico)**: inserisci il codice e salva.
  Si può fare finché il cliente ha pagato al massimo il primo canone.
- Quando il nuovo cliente paga il primo canone vengono creati i premi:
  - **mese gratis di benvenuto** per l'amico (scala il secondo canone);
  - **mese gratis** per chi lo ha presentato, fino a 12 in 12 mesi (`settings.referral_max_months_year`);
  - al **3° amico** (`settings.referral_gift_at`) una **targhetta recensioni** da consegnare a mano.
- Dopo ogni pagamento ricevuto, il webhook accredita i mesi gratis pronti come **credito sul saldo Stripe** del cliente.
  Il credito scala in automatico la fattura successiva, che diventa da 0€.
  - Riceve il credito solo chi è collegato a Stripe, attivo e senza pagamenti falliti; gli altri restano in attesa.
  - Chi è scaduto prima dell'accredito perde il premio.
  - Se il webhook ritenta, non crea un secondo credito: controlla quelli già presenti su Stripe.
- I mesi gratis **non contano** come mensilità per i 36 mesi, ma **azzerano le modifiche incluse** come un rinnovo.
- Nella scheda cliente, scheda **Porta un amico**: codice, amici presentati, premi.
  Puoi segnare una targhetta come consegnata, un mese come accreditato a mano o annullare un premio.
- La dashboard mostra un avviso quando ci sono targhette da consegnare o mesi in attesa.
- Per sospendere la promo: `update public.settings set referral_enabled = false;`
  I premi già creati restano validi.

## Pacchetto annuale (passi 9 e 11)
Dal 6 dicembre 2026 il cliente paga in anticipo 12 canoni a un **prezzo fisso scontato** e riceve 12 canoni di servizio:
Completo **499€**, Base **299€**; con la tariffa ridotta dopo 36 mesi Completo **299€**, Base **249€**
(`settings.package_price_*`). I pacchetti aperti prima restano da 12 + 2 fino alla fine.
Sotto, dove si parla di 14 canoni e di 2 in regalo, vale solo per quei pacchetti vecchi.
Per attivarlo:
1. Esegui `migrations/20261127000000_pacchetto_annuale.sql` (dopo le altre).
2. Pubblica la nuova funzione e ripubblica il webhook:
   ```bash
   supabase functions deploy annual-package
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
   Non servono segreti nuovi: usano la stessa `STRIPE_SECRET_KEY`.
   Se usi una chiave con permessi limitati, deve poter scrivere **Invoices**, **Invoice items** e **Customers**.

Come si usa:
- Il cliente deve avere lo **Stripe customer ID** nella scheda. Può avere già un abbonamento attivo oppure no.
- Scheda cliente → **Pacchetto annuale** → **Crea fattura del pacchetto**:
  - la funzione crea su Stripe una fattura al prezzo fisso del pacchetto (Completo 499€, Base 299€),
    con scadenza a 7 giorni (`settings.package_days_until_due`);
  - Stripe la manda per email al cliente; nella scheda trovi anche il link di pagamento da girare su WhatsApp.
- Quando il cliente paga, il webhook carica sul suo **saldo Stripe** un credito pari a 12 canoni al prezzo pieno:
  lo sconto è già nella fattura.
- Le fatture dell'abbonamento diventano da **0€** finché il credito basta.
  - **Cliente nuovo**: crea l'abbonamento su Stripe **dopo** il pagamento del pacchetto, così anche la prima fattura è da 0€.
  - Ogni rinnovo da 0€ consuma un mese del pacchetto: i primi 12 **contano** come mensilità pagate per i 36 mesi,
    gli ultimi 2 sono in regalo e **non contano**.
  - Le **modifiche incluse** ripartono a ogni rinnovo, come sempre: 3 al mese, non 42 tutte insieme.
  - Finiti i 14 mesi, l'abbonamento torna da solo al pagamento mensile. Il cliente può comprare un nuovo pacchetto.
- Un solo pacchetto aperto per cliente.
- **Annullare la fattura** non pagata: pulsante nella scheda, la annulla anche su Stripe.
- **Il pacchetto non è rimborsabile** (contratto, Art. 8-ter.5). La scheda mostra la **fine prevista**.
  - Se il cliente disdice: il servizio resta attivo fino alla fine del pacchetto. Su Stripe imposta la cancellazione
    dell'abbonamento a quella data, così dopo non parte nessun addebito.
  - **Chiudi prima della fine** solo per risoluzione (Art. 15, nessun rimborso) o se chiudi tu il servizio:
    in quel caso la scheda mostra il rimborso in proporzione ai canoni rimasti, da fare **a mano su Stripe**
    insieme all'azzeramento del credito residuo.
- Se nello stesso periodo il cliente ha anche un mese gratis «Porta un amico», i rinnovi da 0€ si attribuiscono prima
  al pacchetto: il conteggio delle mensilità resta giusto, il pacchetto risulta finito un mese prima.
- Per sospendere l'offerta: `update public.settings set package_enabled = false;` I pacchetti già pagati restano validi.

## Regole implementate
- **Mensilità e 36 mesi**:
  - dalla mensilità indicata in `settings.loyalty_warning_from` (34) compare l'avviso;
  - dalla 36ª compare il pulsante per applicare la nuova tariffa (Completo 49→29€, Base 29→24€);
  - la funzione rifiuta l'applicazione prima della 36ª e una seconda volta;
  - ogni applicazione viene annotata nel registro del cliente.
  - Soglie e tariffe si cambiano nella tabella `settings`.
- **Modifiche del mese**:
  - conta i ticket «Modifica inclusa» aperti dall'ultimo pagamento registrato (una mensilità conteggiata), esclusi i rifiutati;
  - ogni rinnovo pagato azzera il contatore; un pagamento fallito o un conguaglio no;
  - clienti senza pagamenti Stripe: mese solare corrente, con l'ora italiana;
  - quota: 3 per il Completo, 0 per il Base, dove le modifiche sono a pagamento.
- **Date di chiusura dei ticket**: impostate e azzerate in automatico quando cambia lo stato.
- **Link ticket del cliente**:
  - nel database si salva solo l'hash sha256 del link;
  - il link si vede una volta sola, al momento della generazione;
  - rigenerarlo disattiva quello vecchio.
- **Area clienti** (`ticket.html?t=…`):
  - nessun account per il cliente: il codice nel link (256 bit casuali) lo identifica;
  - la pagina chiama solo due funzioni del database, `client_portal` e `client_portal_create_ticket`;
  - le funzioni restituiscono nome dell'attività, piano, modifiche del mese e storico dei ticket del cliente,
    senza note interne, contatti o dati Stripe;
  - tipi di richiesta:
    - «Modifica»: inclusa nel Completo; per il Base diventa extra, perché le modifiche costano 20€/ora;
    - «Nuova funzionalità»: diventa extra / preventivo;
    - «Problema»: diventa assistenza;
  - limiti: massimo 5 richieste in 24 ore per cliente, titolo da 3 a 120 caratteri, descrizione fino a 4000;
  - con l'abbonamento scaduto il cliente vede lo storico ma non può aprire nuove richieste;
  - dalla dashboard puoi cambiare la categoria di ogni ticket, per esempio da «Modifica inclusa» a «Extra».
- **Permessi**: solo gli utenti in `public.admins` leggono e scrivono. Gli altri utenti autenticati e i visitatori anonimi non vedono nulla.

## Bonifico periodico (passo 10)
Alternativa a Stripe per chi la chiede (nella scheda, Metodo di pagamento = Bonifico): il cliente imposta nella sua banca un bonifico periodico mensile e tu segni nel
gestionale quelli arrivati. Esegui `migrations/20261204000000_bonifici.sql` (dopo le altre).

### L'idea
Per ogni cliente il gestionale conta i **canoni coperti** a partire dal **primo giorno di servizio**.
«Coperto fino al» = primo giorno + canoni coperti, meno un giorno. Tutto il resto sposta questo numero:

| Cosa succede | Canoni coperti | Mensilità per i 36 mesi |
|---|---|---|
| Bonifico del canone | +1 (o più, se paga più mesi insieme) | +1 per canone |
| Mese gratis «Porta un amico» | +1, senza incasso | no |
| Pacchetto annuale | +12 con un solo bonifico (+14 per i pacchetti vecchi 12 + 2) | i primi 12, uno al mese man mano che iniziano |
| Incasso che non è un canone (extra) | 0 | no |

Se un cliente paga anche il mese che doveva saltare, il bonifico copre il mese dopo: il credito non si perde.
La durata di un canone è `settings.billing_period`: 1 mese, come scritto su sito e contratto.

### Come si usa
- **Causale**: ogni cliente ha la sua, `NOIFLA 001`, `NOIFLA 002`… (scheda Dati e area clienti). Mettila nel contratto e nel messaggio di benvenuto.
- **Bonifico arrivato**: scheda cliente → **Pagamenti** → importo, data, canoni coperti (di solito 1) → **Segna come pagato**.
  - Al primo bonifico scegli anche **il giorno da cui parte il servizio**: è il giorno di scadenza di tutti i mesi successivi.
  - Segnato per errore? **Annulla** sull'ultimo movimento.
- **Cliente che pagava già prima del gestionale**: nella scheda Dati scrivi il primo giorno di servizio e quanti canoni ha già coperto.
- **Ritardi** (giorni in `settings`): dopo 3 giorni promemoria, dopo 10 secondo avviso, dopo 15 sospensione del sito, dopo 30 chiusura.
  La dashboard mostra chi è in ritardo e cosa fare, con il messaggio WhatsApp già scritto. Il cliente passa da solo a «In rinnovo»
  e torna «Attivo» appena segni il bonifico. Sospendere il sito e segnare il cliente come «Scaduto» restano a te.
- **36 mesi**: il pulsante **Applica** cambia la tariffa nel gestionale e prepara il messaggio WhatsApp per chiedere al cliente
  di cambiare l'importo del bonifico.
- **Porta un amico**: quando l'amico paga il primo canone, a tutti e due si aggiunge un canone coperto, in automatico.
  La targhetta non c'è più: le targhette promesse e non consegnate sono state annullate.
- **Pacchetto annuale**: scheda **Pacchetto annuale** → importo (499€ + 2€ di bollo per il Completo, già scritto) e data → **Segna il pacchetto come pagato**.
  Il cliente sospende il bonifico periodico per 12 mesi. **Chiudi prima della fine** toglie i canoni non ancora iniziati;
  l'eventuale rimborso lo fai tu con un bonifico.
- **Restyling incluso**: dopo 36 mensilità pagate (`settings.restyling_after_months`) la scheda mostra «Restyling incluso da fare»,
  con il messaggio WhatsApp già scritto. Grafica nuova, stessa struttura e stessi contenuti; una volta sola e fuori dalle 3 modifiche al mese.
  Finito il lavoro, **Segna restyling fatto**. Nell'area clienti il cliente vede quanti canoni mancano e può prenotarlo.
- Ogni volta che apri il gestionale vengono fatti i conti del giorno (mesi dei pacchetti, mesi gratis, ritardi).

### Email del mattino
Ogni mattina, se c'è qualcosa da fare, ti arriva un'email con bonifici in ritardo, pacchetti che finiscono tra 30 o 7 giorni
e clienti vicini ai 36 mesi. Se non c'è niente, non arriva nulla.
1. Inventa un segreto lungo (almeno 24 caratteri casuali) e impostalo su Supabase, insieme ai segreti delle email:
   ```bash
   supabase secrets set DIGEST_SECRET=... RESEND_API_KEY=re_... MAIL_FROM="Gestionale Noifla <avvisi@tuodominio.it>" ADMIN_EMAIL=tua@email.it ADMIN_URL=https://noifla-digital-studio.pages.dev/admin
   ```
2. Pubblica la funzione:
   ```bash
   supabase functions deploy daily-digest --no-verify-jwt
   ```
3. Su GitHub: **Settings → Secrets and variables → Actions → Secrets** → `DIGEST_SECRET` con lo stesso valore.
   La variabile `SUPABASE_URL` è quella già usata da «Supabase sempre attivo».
4. Provala da **Actions → Avvisi del mattino → Run workflow**.

GitHub sospende i workflow programmati dopo 60 giorni senza modifiche al repository: ti avvisa per email, basta riattivarlo.
Anche senza email, il gestionale mostra gli stessi avvisi quando lo apri.

## Ricerca clienti in zona (passo 12)

`ricerca.html` (link «Ricerca clienti» in alto nel gestionale, stesso login) cerca su Google Maps le attività
entro 5, 10, 20, 30, 50, 75 o 100 km da una zona e tiene **solo**:

| Criterio | Come lo riconosce |
|---|---|
| Senza sito né social | su Google Maps non c'è un sito, oppure c'è solo una scheda su un portale (TripAdvisor, PagineGialle, TheFork…) |
| Solo social | il «sito» su Google è Facebook, Instagram, Linktree, TikTok…; oppure segni tu «Ha i social» su un'attività senza sito |
| Sito vecchio o fatto male | la funzione apre la home e dà punti: non adatto al telefono, senza HTTPS, copyright vecchio, Flash, frame, tabelle, WordPress/Joomla vecchi, FrontPage, dominio gratuito o parcheggiato, sito in costruzione, sito che non si apre o dà errore. Da 3 punti in su resta in elenco, con i motivi |

Le attività con un sito a posto, quelle chiuse per sempre e quelle fuori dal raggio non vengono salvate.
I siti che bloccano i controlli automatici vengono scartati (la pagina dice quanti sono).
Google non dice se un'attività ha i social: per quelle senza sito ci sono i pulsanti «Cerca Instagram» e «Cerca Facebook» e la scelta «Social: da controllare / Nessun social / Ha i social».

**Mestieri.** Il menu a tendina «Mestieri» ha un elenco per gruppi (ristorazione, casa e cantiere, bellezza…) da spuntare,
più un campo per scriverne altri separati da virgola. Senza nessun mestiere scelto cerca **tutti** quelli dell'elenco,
uno dopo l'altro (due alla volta); il pulsante «Ferma» interrompe dopo quelli in corso.

**Oltre le 60 attività.** Google dà al massimo 60 attività per ricerca. Con «Più risultati» la funzione, quando una zona
arriva a 60, la divide in 4 zone più piccole e cerca in ognuna, fino a 15 chiamate per mestiere invece di 3.
L'elenco salvato si sfoglia a pagine da 25 (1, 2, 3…).

Per ogni attività: telefono, WhatsApp (solo cellulari), sito, Google Maps, stato (**Da contattare**, **Contattata**,
**Interessata in futuro** con la data in cui richiamare, **Non interessata**, **Cliente**) e note.
Stato, note e social li scrivi solo tu: una nuova ricerca non li tocca mai.

**Ricerca a risparmio** (`migrations/20261209000000_ricerca_risparmio.sql`). Per ogni pagina la funzione chiede a Google
prima solo gli **identificativi** delle attività (Text Search «IDs Only»: gratuita e senza limiti), poi i dettagli
a pagamento **solo delle attività mai viste**: fino a 2 nuove una per una (Place Details), da 3 in su la pagina intera.
- Sono «già viste» le attività salvate e quelle scartate di recente (`prospect_seen`, solo l'identificativo e il giudizio):
  sito a posto e chiuse per 6 mesi (poi il sito si ricontrolla), sito che blocca i controlli e fuori raggio per 30 giorni.
- Ripetere una zona già cercata costa poco o niente. Nelle zone con molte attività Google non dà sempre le stesse 60:
  le prime ripetizioni possono trovarne ancora qualcuna nuova e pagare qualche chiamata.
- Le attività **nuove** dell'ultima ricerca stanno in cima con l'etichetta «Nuova» (filtro «Solo le nuove dell'ultima ricerca»).
- **Ordina per**: nuove prima (poi chi va richiamato oggi), nome dalla A alla Z, più vicine, più recensioni su Google, sito peggiore prima.
- **Aggiorna elenco**: cambi zona o raggio e vedi le attività già salvate lì, senza cercare su Google. Il centro della zona
  si prende dalle zone già cercate o si stima dalle attività salvate in quel paese; solo una zona mai vista costa 1 chiamata.
- **Ricerche già fatte**: lo storico (`prospect_searches`) con giorno, zona, raggio, mestieri, nuove trovate e chiamate a pagamento.

**Telefonate e clienti** (`migrations/20261210000000_ricerca_contatti.sql`).
- **Esito con un tocco**: «Non risponde», «Da richiamare» (richiamo fra 2 giorni, la data si cambia) e «Passare di persona».
  Ogni tocco conta un tentativo e scrive una riga datata nelle note. Dopo 3 tentativi, se l'ultimo è «Non risponde», l'attività scende in fondo
  (tranne nell'ordine alfabetico). Il filtro «Da visitare di persona» raccoglie quelle da girare a piedi.
- **Prima da chiamare**: ordine per punteggio (senza niente > solo social > sito vecchio, più recensioni e voto ≥ 4, più vicine,
  e prima chi va richiamato oggi).
- Etichetta **«Senza sito da almeno…»**: da quando l'attività è stata trovata la prima volta (Google non dà la data di apertura).
- **Ricontrolla sito**: 1 chiamata (Place Details) prima di telefonare. Se ora ha un sito a posto esce da quelle da lavorare;
  se su Google risulta chiusa diventa «Non interessata».
- **Mappa**: vista Elenco/Mappa con OpenStreetMap (Leaflet da jsdelivr, gratuito, nessuna chiave), colori per criterio,
  indicazioni stradali di Google Maps nel fumetto. Per organizzare un giro di visite.
- **Come va per mestiere**: trovate, contattate, in futuro, clienti, no e percentuale di sì per ogni mestiere cercato.
- **Diventa cliente in automatico** (`migrations/20261211000000_ricerca_cliente_auto.sql`): con «È diventata cliente»
  o scegliendo «Cliente» in «Sezione», l'attività entra da sola in «Clienti e ticket» con nome, telefono e sito
  (se era un sito vecchio); categoria, indirizzo, link e note della ricerca finiscono in una nota «Altro» del cliente.
  Se nel gestionale c'è già un cliente con lo stesso nome o telefono, si collega quello. Piano, tariffa e pagamento
  li completi da «Apri il cliente»: il metodo di pagamento resta «Da scegliere» finché non scegli Stripe o bonifico
  (`migrations/20261212000000_metodo_da_scegliere.sql`; senza metodo non ci sono avvisi di pagamento).
  Spostandola poi in un'altra sezione, la scheda nel gestionale resta.
  Il riquadro «diventate clienti» in alto le mostra tutte.
  (Il link `admin.html?da_ricerca=<id>` apre ancora la scheda nuovo cliente già compilata, da salvare a mano.)
- **Email del mattino**: la sezione «Da richiamare» elenca le attività con il richiamo arrivato (anche in ritardo).

### Chiave Google Maps
1. Su https://console.cloud.google.com crea un progetto e collega un account di fatturazione (serve una carta).
2. **APIs & Services → Library**: attiva **Places API (New)**.
3. **APIs & Services → Credentials → Create credentials → API key**. Poi **Edit API key**:
   in «API restrictions» scegli **Restrict key** e seleziona solo **Places API (New)**. Lascia «Application restrictions» su None:
   la chiave la usa solo la funzione su Supabase, mai il browser.
4. **Billing → Budgets & alerts**: crea un budget (es. 5 €) con avviso email, così sai subito se superi la parte gratuita.
5. Inserisci la chiave:
   - online: `supabase secrets set GOOGLE_MAPS_API_KEY=...` e `supabase functions deploy prospect-search`;
   - in locale: aggiungi `GOOGLE_MAPS_API_KEY=...` in `supabase/functions/.env` (mai nel repository) e avvia
     `npx supabase@2.20.12 functions serve` (le CLI più nuove non leggono questo `config.toml`).

**Costi.** Ogni mestiere usa fino a 3 chiamate «Text Search» con sito e telefono (tariffa Enterprise di Google), 15 con
«Più risultati», più una per trovare la zona quando la cambi. Google regala circa 1.000 chiamate Enterprise al mese.
Cercare tutti i mestieri dell'elenco ne usa fino a circa 180 (fino a circa 900 con «Più risultati»): prima di partire la
pagina dice quante chiamate al massimo userà e chiede conferma; sotto il pulsante mostra quante ne hai usate nel mese
(contate da quel browser).
Oltre si paga (circa 35 $ ogni 1.000 chiamate). Il contatore è in Google Cloud → APIs & Services → Places API (New) → Metrics.
Senza «Più risultati» ogni mestiere restituisce al massimo 60 attività: la pagina dice per quali mestieri è successo.

## Stripe metodo principale (passo 13)
Dal 7 dicembre 2026 i clienti pagano con **Stripe**: abbonamento mensile con **carta** (anche Apple Pay e Google Pay)
o **addebito SEPA** sul conto. Il bonifico periodico resta per chi lo chiede. La fattura elettronica si emette come sempre
con Fiscozen: la ricevuta di Stripe non è una fattura.

### Per partire (dopo la P.IVA)
1. Esegui `migrations/20261208000000_stripe_principale.sql` (dopo le altre). I clienti con bonifici già registrati
   restano «Bonifico», tutti gli altri diventano «Stripe».
2. Su Stripe, **Impostazioni → Metodi di pagamento**: attiva **Carte** e **Addebito diretto SEPA**.
3. Su Stripe, nei due prodotti, crea (o recupera) i **prezzi mensili pieni**: Completo **49€**, Base **29€**, in euro, ricorrenti mensili.
4. **Segreti** (oltre a quelli del passo 4 e 5):
   ```bash
   supabase secrets set STRIPE_PRICE_COMPLETO=price_... STRIPE_PRICE_BASE=price_... SITE_URL=https://noifla-digital-studio.pages.dev
   ```
   `SITE_URL` è il sito dove torna il cliente dopo il pagamento (`pagamento.html`). Con il dominio definitivo aggiornalo.
5. **Pubblica le funzioni**:
   ```bash
   supabase functions deploy stripe-checkout
   supabase functions deploy stripe-webhook --no-verify-jwt
   supabase functions deploy apply-loyalty-price
   supabase functions deploy annual-package
   ```
6. Nel webhook su Stripe aggiungi l'evento **`checkout.session.completed`** (vedi passo 4).
7. Su Stripe, **Impostazioni → Fatturazione → Abbonamenti ed email**: attiva le email ai clienti per i **pagamenti non riusciti**
   e i **tentativi automatici** (Smart Retries), così Stripe riprova e avvisa il cliente da solo.

### Metodi di pagamento della scheda cliente (`migrations/20261213000000_metodi_bonifico_regalo.sql`)
- **Stripe**: carta o addebito SEPA.
- **Bonifico periodico**: parte da solo ogni mese (messaggio con le istruzioni passo passo).
- **Bonifico ordinario** e **Bonifico istantaneo**: li fa il cliente ogni volta, per esempio per il **pacchetto annuale**.
  Per il gestionale sono bonifici come il periodico: stessa causale, copertura e avvisi di ritardo, pacchetto con il
  bonifico unico in «Pacchetto annuale». «Messaggio bonifico» manda i dati per il bonifico del mese.
- **Contanti (solo pacchetto annuale)** (`migrations/20261214000000_contanti.sql`): in «Pacchetto annuale» scegli
  «Pagato con: Contanti». Il pagamento finisce in Pagamenti come «Contanti», sotto i 5.000 € (limite di legge, controllato
  anche dal database). Nessun canone mensile in contanti: il modulo dei bonifici mensili è nascosto. Emetti sempre la fattura
  con modalità di pagamento contanti. Anche un cliente con bonifico può pagare il pacchetto in contanti; uno con Stripe
  deve prima cambiare metodo. Nel database è un pagamento a mano (`payment_method` bonifico, `transfer_kind` contanti).
  Contratto: v9 (Artt. 8.3 e 8-ter.2); sito: `index.html` e `pacchetto-annuale.html`.
- **Regalo**: sito fatto per un amico. Canone a 0 €, niente pagamenti, avvisi o pacchetto; ticket e modifiche come gli altri.
- **Da scegliere**: i clienti arrivati dalla ricerca clienti, finché non scegli tu.
Nel database il metodo è `payment_method` (stripe, bonifico, regalo) e il tipo di bonifico è `transfer_kind`.
Dopo la migrazione ripubblica `annual-package` (rifiuta il pacchetto per i siti in regalo e senza metodo).

### Come si usa
- Bozza approvata → scheda del cliente → **Link di pagamento Stripe** → **Manda su WhatsApp**.
  - Il link vale 23 ore (massimo di Stripe). Se scade, ne crei un altro.
  - Quando il cliente paga, la scheda si collega da sola a Stripe (customer e abbonamento): non devi copiare ID.
  - Se il cliente era già coperto (bonifici, pacchetto, mese gratis), il primo addebito parte **il giorno dopo la copertura**:
    il link si può creare solo nell'ultimo mese coperto.
- **Pagamento non riuscito**: Stripe riprova e scrive al cliente. Nella scheda trovi **Link per pagare la fattura**, da mandare
  su WhatsApp: il cliente può pagare con un'altra carta o con il conto. Gli avvisi di ritardo per i clienti Stripe partono solo
  se un pagamento è davvero fallito (l'addebito SEPA impiega qualche giorno: non è un ritardo).
- **Cambio di metodo**: nella scheda cambia «Metodo di pagamento» e salva.
  - Da Stripe a bonifico: annulla l'abbonamento su Stripe, poi «Messaggio bonifico».
  - Da bonifico a Stripe: «Link di pagamento Stripe»; il primo addebito parte dopo l'ultimo canone coperto.
- **Porta un amico**: per i clienti Stripe il mese gratis diventa un credito sul saldo Stripe al pagamento successivo.
- **Pacchetto annuale**: per i clienti Stripe la fattura del pacchetto parte da Stripe (passo 9); per chi paga con bonifico
  si registra il bonifico unico (passo 10).
- **Tariffa ridotta dopo 36 mesi**: per i clienti Stripe cambia anche il prezzo dell'abbonamento (passo 5).

### Prova in locale
Con le chiavi **test** in `functions/.env` (`STRIPE_SECRET_KEY=sk_test_...`, `STRIPE_PRICE_COMPLETO`, `STRIPE_PRICE_BASE`):
crea un link dal gestionale, pagalo con la carta di prova `4242 4242 4242 4242` e inoltra i webhook alla funzione locale con
`stripe listen --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook`.

## Sicurezza: controlli alla messa online

Revisione di dicembre 2026 (migrazione `20261215000000_permessi_minimi.sql`): chi visita il sito senza
login non legge nessuna tabella, l'area clienti passa solo dalle funzioni col codice personale, e la CSP
di ogni pagina ammette solo il codice del sito e le librerie usate (Bootstrap, supabase-js, Leaflet, GSAP).

Quando il progetto va online, nella dashboard di Supabase e su Cloudflare:

1. **Authentication → Sign In / Providers:** «Allow new users to sign up» spento (gli admin si creano a mano).
2. **Authentication → Policies → Password:** almeno 12 caratteri, maiuscole, minuscole e numeri.
3. **Segreto `ALLOWED_ORIGINS`** delle funzioni = indirizzo del sito (es. `https://noifla-digital-studio.pages.dev`):
   senza, le funzioni rispondono a qualsiasi sito (il login resta comunque obbligatorio).
4. **CSP:** in `admin.html`, `ricerca.html` e `ticket.html` togliere `http://127.0.0.1:54321 ws://127.0.0.1:54321`,
   che servono solo in locale (anche in `img-src`, per le foto dei ticket).
5. **Repository pubblico:** mai chiavi nei file. I segreti stanno in Supabase (`supabase secrets set`) e su
   GitHub (Settings → Secrets). I log delle Actions sono pubblici: scrivono solo il codice di risposta.
6. **Backup:** attivare i backup giornalieri del database.
