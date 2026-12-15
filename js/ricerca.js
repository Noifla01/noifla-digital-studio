/* Noifla Digital Studio — ricerca clienti in zona (pagina ricerca.html del gestionale).
   Cerca su Google Maps con la funzione `prospect-search` e salva solo le attività senza sito, con solo i social
   o con un sito vecchio. Qui si segnano contatti, note e «interessato in futuro».
   Il login è quello del gestionale; tutto il testo viene scritto con textContent, mai come HTML. */
(function () {
  'use strict';

  var cfg = window.NOIFLA_SUPABASE || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var STORE = 'noifla-ricerca';
  var CALLS_STORE = 'noifla-ricerca-chiamate';
  var ZONES_STORE = 'noifla-ricerca-zone';
  var VIEW_STORE = 'noifla-ricerca-vista';   // elenco, mappa o tutti e due
  var TOUR_STORE = 'noifla-ricerca-giro';    // tappe del giro di visite   // zone già trovate su Google: non si cercano più
  var PAGE = 25;              // attività per pagina nell'elenco
  var FREE_CALLS = 1000;      // chiamate «Text Search Enterprise» gratuite al mese su Google
  var CALLS = { normale: 3, ampia: 15 };   // come in supabase/functions/prospect-search/handler.js

  // mestieri del menu a tendina, per gruppi
  var TRADES = [
    ['Ristorazione', ['ristorante', 'pizzeria', 'trattoria', 'osteria', 'piadineria', 'sushi', 'kebab', 'bar', 'pub', 'enoteca', 'pasticceria', 'gelateria', 'panificio']],
    ['Alimentari', ['macelleria', 'pescheria', 'frutta e verdura', 'alimentari', 'gastronomia']],
    ['Bellezza e benessere', ['parrucchiere', 'barbiere', 'centro estetico', 'nail center', 'tatuatore', 'massaggi', 'palestra']],
    ['Casa e cantiere', ['idraulico', 'elettricista', 'impresa edile', 'muratore', 'imbianchino', 'piastrellista', 'falegname', 'fabbro', 'serramenti', 'giardiniere', 'impresa di pulizie']],
    ['Auto e moto', ['officina meccanica', 'carrozzeria', 'gommista', 'elettrauto', 'autolavaggio', 'concessionaria moto']],
    ['Negozi', ['negozio di abbigliamento', 'calzature', 'ferramenta', 'fiorista', 'ottico', 'gioielleria', 'cartoleria', 'negozio di animali', 'sartoria', 'calzolaio']],
    ['Salute e servizi', ['studio fisioterapico', 'veterinario', 'toelettatura', 'lavanderia', 'scuola guida', 'fotografo']],
    ['Ospitalità', ['bed and breakfast', 'agriturismo', 'affittacamere', 'hotel']],
    ['Mare e turismo', ['stabilimento balneare', 'chiosco', 'campeggio', 'noleggio bici', 'noleggio barche', 'scuola di vela']]
  ];
  var ALL_TRADES = [].concat.apply([], TRADES.map(function (g) { return g[1]; }));

  var KIND = {
    nessun_sito: ['Senza sito né social', 'bad'],
    solo_social: ['Solo social', 'warn'],
    sito_vecchio: ['Sito vecchio', 'info'],
    cliente_gestionale: ['Cliente del gestionale', 'ok']
  };
  var STATUS = {
    da_contattare: ['Da contattare', 'muted'],
    contattato: ['Contattata', 'info'],
    interessato_futuro: ['Interessata in futuro', 'warn'],
    non_interessato: ['Non interessata', 'bad'],
    cliente: ['Cliente', 'ok']
  };

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (attrs[k] != null && attrs[k] !== false) n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function badge(text, tone) { return el('span', { class: 'adm-badge adm-badge--' + (tone || 'muted'), text: text }); }
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg; t.hidden = false; t.classList.toggle('is-bad', !!bad);
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 3500);
  }
  function show(id) { ['#viewConfig', '#viewLogin', '#viewApp'].forEach(function (v) { $(v).hidden = v !== id; }); }
  function todayIso() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
  var dfDate = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' });
  function fmtDate(v) { return v ? dfDate.format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T12:00:00Z' : v)) : '–'; }
  // solo link http(s): i dati arrivano da Google, ma un «javascript:» non deve mai finire in un href
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? u : null; }
  function km(a, b) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    var h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.pow(Math.sin(dLng / 2), 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // numero di cellulare italiano per WhatsApp (i fissi non hanno WhatsApp)
  function mobile(phone) {
    var d = String(phone || '').replace(/\D/g, '').replace(/^00/, '').replace(/^39(?=3\d{8,9}$)/, '');
    return /^3\d{8,9}$/.test(d) ? '39' + d : null;
  }
  // numero fisso italiano per provare WhatsApp (alcune attività usano WhatsApp Business sul fisso)
  function landline(phone) {
    var d = String(phone || '').replace(/\D/g, '').replace(/^00/, '').replace(/^39(?=0\d{5,10}$)/, '');
    return /^0\d{5,10}$/.test(d) ? '39' + d : null;
  }

  /* ---------- messaggi pronti per WhatsApp e social ---------- */
  var MSG_KEY = 'noifla_rc_msg_v1';
  var MSG_DEFAULT = {
    nessun_sito: 'Buongiorno, sono Alfion di Noifla Digital Studio. Ho visto che {nome} non ha ancora un sito internet. Se le fa piacere le preparo una bozza gratis: la vede prima e decide solo dopo se tenerla, da 29€ al mese con dominio e hosting compresi. Le interessa? Se preferisce non essere ricontattato me lo dica pure, non le scriverò più.',
    solo_social: 'Buongiorno, sono Alfion di Noifla Digital Studio. Ho visto la pagina di {nome}: un sito tutto vostro vi farebbe trovare meglio su Google, anche da chi non usa i social. Se vuole le preparo una bozza gratis da vedere prima di decidere, da 29€ al mese con dominio e hosting compresi. Le interessa? Se preferisce non essere ricontattato me lo dica pure, non le scriverò più.',
    sito_vecchio: 'Buongiorno, sono Alfion di Noifla Digital Studio. Ho visto il sito di {nome}: si potrebbe rendere più veloce e comodo da telefono, così chi vi cerca trova subito orari e contatti. Se vuole le preparo una bozza nuova gratis da vedere prima di decidere. Le interessa? Se preferisce non essere ricontattato me lo dica pure, non le scriverò più.'
  };
  function msgTemplates() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(MSG_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    var out = {};
    Object.keys(MSG_DEFAULT).forEach(function (k) { out[k] = typeof saved[k] === 'string' && saved[k].trim() ? saved[k] : MSG_DEFAULT[k]; });
    return out;
  }
  function msgFor(p) {
    var t = msgTemplates()[group(p)] || MSG_DEFAULT.nessun_sito;
    return t.replace(/\{nome\}/g, p.name || 'la sua attività').replace(/\{paese\}/g, town(p) || '');
  }
  function waHref(num, p) { return 'https://wa.me/' + num + '?text=' + encodeURIComponent(msgFor(p)); }
  // la chat della pagina social, dal link salvato (Instagram e Facebook)
  function socialChat(p) {
    var u; try { u = new URL(p.website); } catch (e) { return null; }
    var host = u.hostname.replace(/^(www|m|web)\./, '');
    var seg = u.pathname.split('/').filter(Boolean);
    if (/(^|\.)instagram\.com$/.test(host)) {
      var user = seg[0];
      if (!user || /^(p|reel|reels|stories|explore|tv)$/i.test(user)) return null;
      return { net: 'Instagram', href: 'https://ig.me/m/' + encodeURIComponent(user) };
    }
    if (/(^|\.)(facebook\.com|fb\.com)$/.test(host)) {
      var id = null;
      if (seg[0] === 'profile.php') id = u.searchParams.get('id');
      else if (seg[0] === 'pages') id = seg[seg.length - 1];
      else if (seg[0] && !/^(groups|events|watch|share|people|sharer\.php)$/i.test(seg[0])) {
        var m = seg[0].match(/-(\d{6,})$/);
        id = m ? m[1] : seg[0];
      }
      if (!id) return null;
      return { net: 'Facebook', href: 'https://m.me/' + encodeURIComponent(id) + '?text=' + encodeURIComponent(msgFor(p)) };
    }
    return null;
  }
  // copia il messaggio, così nella chat dei social basta incollarlo
  function copyMsg(p) {
    var text = msgFor(p);
    var done = function () { toast('Messaggio copiato: nella chat tieni premuto (o Ctrl+V) e incolla, poi invia.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { toast('Non sono riuscito a copiare il messaggio: copialo da «Messaggi pronti».', true); });
    } else toast('Il browser non permette di copiare: copia il messaggio da «Messaggi pronti».', true);
  }
  function socialPill(text, href, p, cls) {
    var a = el('a', { class: cls || 'pill pill--sm', href: href, target: '_blank', rel: 'noopener noreferrer', text: text });
    a.addEventListener('click', function () { copyMsg(p); });
    return a;
  }
  function initMsgForm() {
    var f = $('#msgForm'); if (!f) return;
    function fill(t) { Object.keys(t).forEach(function (k) { f.elements[k].value = t[k]; }); }
    fill(msgTemplates());
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var t = {}; Object.keys(MSG_DEFAULT).forEach(function (k) { t[k] = f.elements[k].value; });
      try { localStorage.setItem(MSG_KEY, JSON.stringify(t)); $('#msgSaved').textContent = 'Salvati.'; }
      catch (err) { $('#msgSaved').textContent = 'Non salvati: il browser non lo permette.'; }
      render();
    });
    $('#msgReset').addEventListener('click', function () {
      if (!confirm('Rimettere i messaggi iniziali? Quelli che hai scritto si perdono.')) return;
      try { localStorage.removeItem(MSG_KEY); } catch (err) {}
      fill(MSG_DEFAULT); $('#msgSaved').textContent = 'Messaggi iniziali rimessi.'; render();
    });
  }

  // il paese dall'indirizzo di Google («Via Roma, 1, 48121 Ravenna RA» o «…, Italia» → «Ravenna»)
  function town(p) {
    var parts = String(p.address || '').split(',').map(function (s) { return s.trim(); })
      .filter(function (s) { return s && !/^ital(ia|y)$/i.test(s); });
    var withCap = parts.filter(function (s) { return /\b\d{5}\b/.test(s); });
    var t = withCap.length ? withCap[withCap.length - 1] : parts[parts.length - 1] || '';
    return t.replace(/\b\d{5}\b/, '').replace(/\s[A-Z]{2}$/, '').trim();
  }

  /* ---------- avvio ---------- */
  var configured = cfg.supabaseUrl && cfg.supabaseAnonKey && !/TUO-PROGETTO|INCOLLA/.test(cfg.supabaseUrl + cfg.supabaseAnonKey);
  if (!configured || !window.supabase) { show('#viewConfig'); return; }
  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });

  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { saved = {}; }
  // newIds: le attività nuove dell'ultima ricerca (mai trovate prima), in alto con l'etichetta «Nuova»
  var state = { rows: [], center: saved.center || null, radius: saved.radius || 10, zone: saved.zone || '', newIds: saved.newIds || [],
    sort: saved.sort || 'nuove', hist: [], view: 'list', listed: [], custs: [] };
  try { var vSaved = localStorage.getItem(VIEW_STORE); if (vSaved === 'map' || vSaved === 'both') state.view = vSaved; } catch (e) { /* niente */ }
  state.page = 0;
  function persist() {
    localStorage.setItem(STORE, JSON.stringify({
      center: state.center, radius: state.radius, zone: state.zone, newIds: state.newIds, sort: state.sort,
      query: $('#sQuery').value, trades: checkedTrades(), deep: $('#sDeep').checked
    }));
  }
  $('#fSort').value = state.sort;
  $('#fSort').addEventListener('change', function () { state.sort = $('#fSort').value; persist(); state.page = 0; render(); });

  /* ---------- chiamate a Google del mese (contate da questo browser) ---------- */
  function monthKey() { return todayIso().slice(0, 7); }
  function callsThisMonth() {
    try { var c = JSON.parse(localStorage.getItem(CALLS_STORE) || '{}'); return c.month === monthKey() ? c.n || 0 : 0; }
    catch (e) { return 0; }
  }
  function addCalls(n) {
    if (!n) return;
    localStorage.setItem(CALLS_STORE, JSON.stringify({ month: monthKey(), n: callsThisMonth() + n }));
    showCalls();
  }
  function showCalls() {
    var n = callsThisMonth();
    $('#callsHint').textContent = 'Chiamate a Google questo mese: ' + n + ' su circa ' + FREE_CALLS + ' gratuite' +
      (n > FREE_CALLS ? ' (oltre si paga, circa 3,5 centesimi l\'una)' : '') + '. Contate da questo browser: il dato preciso è in Google Cloud.';
  }

  /* ---------- menu dei mestieri ---------- */
  function buildTrades(selected) {
    var box = $('#sTradeList');
    TRADES.forEach(function (g) {
      var grp = el('div', { class: 'rc-dd__group' }, [el('strong', { text: g[0] })]);
      g[1].forEach(function (t) {
        var cb = el('input', { type: 'checkbox', class: 'sTrade', value: t });
        cb.checked = selected.indexOf(t) >= 0;
        grp.appendChild(el('label', { class: 'rc-check' }, [cb, ' ' + t]));
      });
      box.appendChild(grp);
    });
    $$('.sTrade').forEach(function (c) { c.addEventListener('change', tradesChanged); });
    tradesChanged();
  }
  function checkedTrades() { return $$('.sTrade').filter(function (c) { return c.checked; }).map(function (c) { return c.value; }); }
  function extraTrades() {
    return $('#sQuery').value.split(',').map(function (t) { return t.trim().slice(0, 120); }).filter(function (t) { return t.length >= 2; });
  }
  // i mestieri da cercare: quelli spuntati più quelli scritti a mano; nessuno = tutti quelli dell'elenco
  function chosenTrades() {
    var list = checkedTrades().concat(extraTrades());
    var out = [];
    list.forEach(function (t) { if (out.indexOf(t.toLowerCase()) < 0) out.push(t.toLowerCase()); });
    return out;
  }
  function tradesChanged() {
    var list = chosenTrades();
    $('#sTradesSum').textContent = !list.length ? 'Tutti i mestieri dell\'elenco (' + ALL_TRADES.length + ')'
      : list.length <= 2 ? list.join(', ')
      : list.length + ' mestieri: ' + list.slice(0, 2).join(', ') + '…';
  }
  $('#sTradeFilter').addEventListener('input', function () {
    var q = this.value.trim().toLowerCase();
    $$('.rc-dd__group').forEach(function (g) {
      var any = false;
      $$('label', g).forEach(function (l) { var ok = !q || l.textContent.toLowerCase().indexOf(q) >= 0; l.hidden = !ok; any = any || ok; });
      g.hidden = !any;
    });
  });
  $('#sTradeAll').addEventListener('click', function () { $$('.sTrade').forEach(function (c) { if (!c.parentNode.hidden) c.checked = true; }); tradesChanged(); });
  $('#sTradeNone').addEventListener('click', function () { $$('.sTrade').forEach(function (c) { c.checked = false; }); tradesChanged(); });
  $('#sQuery').addEventListener('input', tradesChanged);
  // il menu si chiude cliccando fuori o con Esc
  document.addEventListener('click', function (ev) { var d = $('#sTrades'); if (d.open && !d.contains(ev.target)) d.open = false; });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && $('#sTrades').open) { $('#sTrades').open = false; $('#sTradesSum').focus(); } });

  async function boot() {
    var res = await sb.auth.getSession();
    var session = res.data && res.data.session;
    if (!session) { show('#viewLogin'); return; }
    var adm = await sb.rpc('is_admin');
    if (adm.error || adm.data !== true) {
      $('#loginMsg').textContent = 'Questo account non è autorizzato al gestionale.';
      show('#viewLogin');
      return;
    }
    $('#userEmail').textContent = session.user.email || '';
    $('#sZone').value = state.zone;
    if (state.center && state.zone && !state.center.approx && !cachedZone(state.zone)) cacheZone(state.zone, state.center);   // l'ultima zona cercata
    $('#sRadius').value = String(state.radius);
    $('#sQuery').value = saved.query || '';
    $('#sDeep').checked = saved.deep === true;
    buildTrades(saved.trades || []);
    initMsgForm();
    showCalls();
    show('#viewApp');
    await load();
    fillWhoList();
    apResetForm();
    loadAppts();
    loadHist();
  }
  $('#logoutBtn').addEventListener('click', async function () { await sb.auth.signOut(); location.href = 'admin.html'; });

  // keepPage: durante una ricerca l'elenco si aggiorna senza tornare alla prima pagina
  async function load(keepPage) {
    // Supabase ne dà al massimo 1000 per volta: le carico a blocchi
    var all = [], STEP = 1000;
    for (var from = 0; from < 50000; from += STEP) {
      var r = await sb.from('prospects').select('*').order('first_seen_at', { ascending: false }).order('id').range(from, from + STEP - 1);
      if (r.error) { toast('Elenco non caricato: ' + r.error.message, true); return; }
      all = all.concat(r.data || []);
      if (!r.data || r.data.length < STEP) break;
    }
    state.rows = all;
    await loadCusts();
    if (!keepPage) state.page = 0;
    render();
  }
  // i clienti del gestionale (non disdetti): nella lista e sulla mappa insieme alle attività trovate
  async function loadCusts() {
    var r = await sb.from('clients').select('id, business_name, contact_name, phone, site_url, address, lat, lng, plan, payment_method, created_at')
      .neq('subscription_status', 'scaduto').order('business_name').limit(1000);
    if (r.error) { toast('Clienti del gestionale non caricati: ' + r.error.message, true); state.custs = []; return; }
    state.custs = (r.data || []).map(function (c) {
      return { id: c.id, _cust: true, name: c.business_name, contact: c.contact_name, phone: c.phone, website: c.site_url,
        address: c.address, lat: c.lat, lng: c.lng, plan: c.plan, gift: c.payment_method === 'regalo',
        status: 'cliente', client_id: c.id, kind: 'cliente_gestionale', first_seen_at: c.created_at, site_issues: [] };
    });
  }

  /* ---------- storico delle ricerche ---------- */
  async function loadHist() {
    var r = await sb.from('prospect_searches').select('*').order('created_at', { ascending: false }).limit(500);
    if (r.error) { $('#histSum').textContent = '(storico non caricato)'; return; }
    state.hist = r.data || [];
    renderHist();
  }
  // una riga per giorno, zona e raggio, con i mestieri cercati
  function renderHist() {
    var groups = [], by = {};
    state.hist.forEach(function (h) {
      var key = h.created_at.slice(0, 10) + '|' + (h.zone || '') + '|' + h.radius_km;
      var g = by[key];
      if (!g) { g = by[key] = { day: h.created_at, zone: h.zone || (h.lat.toFixed(3) + ', ' + h.lng.toFixed(3)), radius: h.radius_km, trades: [], paid: 0, saved: 0, known: 0, full: [] }; groups.push(g); }
      if (g.trades.indexOf(h.query) < 0) g.trades.push(h.query);
      g.paid += h.calls_paid; g.saved += h.saved; g.known += h.known;
      if (h.zone_full && g.full.indexOf(h.query) < 0) g.full.push(h.query);
    });
    $('#histSum').textContent = groups.length ? '· ' + groups.length + (groups.length === 1 ? ' ricerca' : ' ricerche') + ', l\'ultima il ' + fmtDate(groups[0].day) : '· ancora nessuna';
    var ul = $('#histList'); ul.textContent = '';
    if (!groups.length) { ul.appendChild(el('li', { class: 'adm-empty', text: 'Le ricerche che fai compaiono qui.' })); return; }
    groups.slice(0, 60).forEach(function (g) {
      var t = g.trades.length > ALL_TRADES.length / 2 ? 'quasi tutti i mestieri (' + g.trades.length + ')'
        : g.trades.length > 6 ? g.trades.slice(0, 6).join(', ') + ' e altri ' + (g.trades.length - 6) : g.trades.join(', ');
      ul.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__meta' }, [el('time', { text: fmtDate(g.day) }), el('span', { text: g.zone + ' · ' + g.radius + ' km' })]),
        el('div', { class: 'adm-log__row' }, [
          el('span', { text: t }),
          el('div', { class: 'adm-badges' }, [
            badge(g.saved + (g.saved === 1 ? ' nuova da contattare' : ' nuove da contattare'), g.saved ? 'ok' : 'muted'),
            g.known ? badge(g.known + ' già note', 'muted') : null,
            badge(g.paid + (g.paid === 1 ? ' chiamata a pagamento' : ' chiamate a pagamento'), 'muted'),
            g.full.length ? badge('Zona piena: ' + g.full.length, 'warn') : null
          ])
        ])
      ]));
    });
  }

  /* ---------- ricerca su Google Maps ---------- */
  async function callFn(body) {
    var r = await sb.functions.invoke('prospect-search', { body: body });
    if (r.error) {
      var msg = r.error.message;
      try { var j = await r.error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* risposta senza JSON */ }
      throw new Error(msg);
    }
    return r.data;
  }

  /* ---------- centro della zona ---------- */
  function norm(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
  function zoneKey(zone) { return norm(zone); }
  function cachedZone(zone) {
    try { return (JSON.parse(localStorage.getItem(ZONES_STORE) || '{}') || {})[zoneKey(zone)] || null; } catch (e) { return null; }
  }
  function cacheZone(zone, c) {
    var all = {};
    try { all = JSON.parse(localStorage.getItem(ZONES_STORE) || '{}') || {}; } catch (e) { all = {}; }
    all[zoneKey(zone)] = { lat: c.lat, lng: c.lng, label: c.label };
    localStorage.setItem(ZONES_STORE, JSON.stringify(all));
  }
  // senza chiamate: il centro del paese stimato dalle attività già salvate lì («Cervia RA» → attività di Cervia)
  function guessZone(zone) {
    var name = norm(String(zone).split(',')[0].replace(/\b\d{5}\b/, '').replace(/\s[a-z]{2}$/i, ''));
    if (name.length < 2) return null;
    var pts = state.rows.filter(function (p) { return norm(town(p)) === name; });
    if (pts.length < 3) return null;
    var mid = function (a) { a = a.slice().sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; };
    return { lat: mid(pts.map(function (p) { return p.lat; })), lng: mid(pts.map(function (p) { return p.lng; })),
      label: town(pts[0]) + ' (centro stimato da ' + pts.length + ' attività salvate)', approx: true };
  }
  // precise = per una ricerca serve il centro vero (salvato o da Google), non quello stimato
  async function zoneCenter(zone, precise) {
    var c = cachedZone(zone);
    if (c) return c;
    if (!precise) { c = guessZone(zone); if (c) return c; }
    var g = await callFn({ action: 'geocode', query: zone });
    addCalls(1);
    c = { lat: g.lat, lng: g.lng, label: g.label };
    cacheZone(zone, c);
    return c;
  }

  // «Aggiorna elenco»: nuova zona o nuovo raggio, solo sull'elenco già salvato, senza cercare su Google
  $('#refreshBtn').addEventListener('click', async function () {
    var zone = $('#sZone').value.trim(), btn = $('#refreshBtn');
    if (zone.length < 2) { toast('Scrivi la zona: città, paese o indirizzo.', true); $('#sZone').focus(); return; }
    btn.disabled = true; btn.textContent = 'Aggiorno…';
    try {
      if (!state.center || zone !== state.zone) {
        var calls = callsThisMonth();
        state.center = await zoneCenter(zone, false);
        state.zone = zone;
        if (callsThisMonth() > calls) toast('Zona trovata su Google (1 chiamata): la prossima volta è gratis');
      }
      state.radius = Number($('#sRadius').value);
      $('#fNear').checked = true;
      if (state.sort === 'nuove') { state.sort = 'vicine'; $('#fSort').value = 'vicine'; }   // cambiando zona servono le più vicine
      state.page = 0;
      persist();
      render();
      $('#list').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      toast(e.message || 'Zona non trovata', true);
    } finally {
      btn.disabled = false; btn.textContent = 'Aggiorna elenco';
    }
  });

  var running = null;   // ricerca in corso: { stop: bool }
  $('#stopBtn').addEventListener('click', function () {
    if (running) { running.stop = true; $('#stopBtn').disabled = true; $('#stopBtn').textContent = 'Mi fermo dopo i mestieri in corso…'; }
  });

  $('#searchForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    if (running) return;
    var zone = $('#sZone').value.trim(), radius = Number($('#sRadius').value), deep = $('#sDeep').checked;
    if (zone.length < 2) { toast('Scrivi la zona: città, paese o indirizzo.', true); $('#sZone').focus(); return; }
    var chosen = chosenTrades(), generic = !chosen.length;
    var trades = generic ? ALL_TRADES.slice() : chosen;
    var needGeo = !state.center || zone !== state.zone || state.center.approx;
    if (needGeo && cachedZone(zone)) { state.center = cachedZone(zone); state.zone = zone; needGeo = false; }
    var maxCalls = trades.length * (deep ? CALLS.ampia : CALLS.normale) + (needGeo ? 1 : 0);
    // con le attività già salvate le chiamate vere sono molte meno: questo è il caso peggiore (zona mai cercata)
    if (maxCalls > 30) {
      var after = callsThisMonth() + maxCalls - FREE_CALLS;
      var msg = (generic ? 'Nessun mestiere scelto: cerco tutti i ' + trades.length + ' mestieri dell\'elenco.\n' : 'Cerco ' + trades.length + ' mestieri.\n') +
        'Userà al massimo ' + maxCalls + ' chiamate a pagamento, molte meno se la zona l\'hai già cercata (questo mese ne hai usate ' + callsThisMonth() + ' su circa ' + FREE_CALLS + ' gratuite).\n' +
        (after > 0 ? 'Oltre la parte gratuita potrebbe costare fino a circa ' + (Math.min(after, maxCalls) * 0.035).toFixed(2).replace('.', ',') + ' $.\n' : '') +
        'Può richiedere diversi minuti. Continuo?';
      if (!window.confirm(msg)) return;
    }
    $('#sTrades').open = false;
    var btn = $('#searchBtn'), stop = $('#stopBtn'), box = $('#searchResult');
    btn.disabled = true; box.hidden = true;
    stop.hidden = false; stop.disabled = false; stop.textContent = 'Ferma';
    running = { stop: false };
    persist();
    var tot = { tenute: 0, in_raggio: 0, sito_ok: 0, non_controllati: 0, chiamate: 0, gia_note: 0 }, full = [], errors = [], done = 0, ids = [];
    state.newIds = [];   // le «Nuove» sono solo quelle di questa ricerca
    try {
      if (needGeo) {
        btn.textContent = 'Cerco la zona…';
        state.center = await zoneCenter(zone, true);
        state.zone = zone;
      }
      state.radius = radius;
      var next = 0;
      async function worker() {
        while (next < trades.length && !running.stop && errors.length < 3) {
          var t = trades[next++];
          btn.textContent = 'Cerco ' + (done + 1) + ' di ' + trades.length + ': ' + t + '…';
          try {
            var res = await callFn({ action: 'search', lat: state.center.lat, lng: state.center.lng, radius_km: radius, query: t, deep: deep, zone: state.center.label });
            var s = res.stats;
            Object.keys(tot).forEach(function (k) { tot[k] += s[k] || 0; });
            addCalls(s.chiamate || 0);
            if (s.limite) full.push(t);
            (res.prospects || []).forEach(function (p) { if (ids.indexOf(p.id) < 0) ids.push(p.id); });
          } catch (e) {
            errors.push(t + ': ' + (e.message || 'errore'));
          }
          done++;
          state.newIds = ids.slice();
          persist();
          await load(true);
        }
      }
      await Promise.all([worker(), worker()]);
      state.page = 0;   // a ricerca finita l'elenco riparte dalla prima pagina
      if (ids.length && state.sort !== 'nuove') { state.sort = 'nuove'; $('#fSort').value = 'nuove'; persist(); }   // le nuove in alto
      render();
      loadHist();
      box.textContent = '';
      box.appendChild(el('p', null, [
        el('strong', { text: tot.tenute + (tot.tenute === 1 ? ' attività nuova da contattare' : ' attività nuove da contattare') }),
        ' su ' + tot.in_raggio + ' mai viste prima entro ' + radius + ' km da ' + state.center.label +
        ' (' + (generic ? 'tutti i mestieri, ' : '') + done + (done === 1 ? ' mestiere' : ' mestieri') + ', ' + tot.chiamate +
        (tot.chiamate === 1 ? ' chiamata' : ' chiamate') + ' a pagamento). ' +
        (tot.gia_note ? 'Saltate senza costi ' + tot.gia_note + ' già trovate o scartate prima. ' : '') +
        (tot.sito_ok ? 'Scartate ' + tot.sito_ok + ' con un sito a posto. ' : '') +
        (tot.non_controllati ? 'Scartate ' + tot.non_controllati + ' con un sito che non si lascia controllare. ' : '') +
        (done < trades.length ? 'Fermata dopo ' + done + ' mestieri su ' + trades.length + '. ' : '')
      ]));
      if (full.length) box.appendChild(el('p', { class: 'adm-hint', text: (deep
        ? 'Anche con «Più risultati» Google non ha dato tutto per: '
        : 'Google si è fermato a 60 attività per: ') + full.join(', ') + '. ' +
        (deep ? 'Riduci il raggio o cerca da una zona più vicina.' : 'Spunta «Più risultati» e cerca di nuovo questi mestieri per vederne altre.') }));
      if (errors.length) box.appendChild(el('p', { class: 'adm-hint', text: 'Non riuscite: ' + errors.join(' · ') }));
      box.hidden = false;
      if (errors.length && !done) toast(errors[0], true);
    } catch (e) {
      toast(e.message || 'Errore nella ricerca', true);
    } finally {
      running = null;
      btn.disabled = false; btn.textContent = 'Cerca su Google Maps';
      stop.hidden = true;
    }
  });
  $('#sRadius').addEventListener('change', function () { state.radius = Number($('#sRadius').value); state.page = 0; persist(); render(); });
  $('#sDeep').addEventListener('change', persist);

  /* ---------- filtri ---------- */
  function group(p) {   // in quale dei tre criteri cade l'attività
    if (p.kind === 'nessun_sito') return p.has_social === true ? 'solo_social' : 'nessun_sito';
    return p.kind;
  }
  function isOpen(p) { return p.status !== 'non_interessato' && p.status !== 'cliente' && !p.site_ok_now; }
  // da richiamare oggi: «interessata in futuro» arrivata alla data o «da richiamare» dopo una telefonata
  function dueToday(p) { return !!p.follow_up_on && p.follow_up_on <= todayIso() && isOpen(p); }
  // dopo 3 tentativi, se l'ultimo è «Non risponde», l'attività scende in fondo all'elenco
  function giveUp(p) { return (p.attempts || 0) >= 3 && p.last_outcome === 'non_risponde'; }
  // da quanto tempo (almeno) è senza sito: da quando l'abbiamo trovata la prima volta
  function sinceLabel(p) {
    if (!p.first_seen_at || p.site_ok_now) return null;
    var days = Math.floor((Date.now() - new Date(p.first_seen_at).getTime()) / 86400000);
    if (days < 30) return null;
    var m = Math.floor(days / 30.44), y = Math.floor(m / 12);
    var t = m < 12 ? (m === 1 ? '1 mese' : m + ' mesi') : (y === 1 ? '1 anno' : y + ' anni');
    var g = group(p);
    return (g === 'sito_vecchio' ? 'Sito vecchio' : g === 'solo_social' ? 'Solo social' : 'Senza sito') + ' da almeno ' + t;
  }
  // punteggio per «Prima da chiamare»: chi non ha niente, è conosciuto e ha buone recensioni, vicino
  function priority(p) {
    var g = group(p);
    var w = g === 'nessun_sito' ? 3 : g === 'solo_social' ? 2 : 1 + (p.site_score || 0) / 5;
    var d = state.center ? km(state.center, p) : 0;
    return w + Math.log10((p.reviews || 0) + 1) * 1.5 + ((p.rating || 0) >= 4 ? 1 : 0) - d / 10 + (dueToday(p) ? 5 : 0);
  }
  function visible() {
    var text = $('#fText').value.trim().toLowerCase();
    var st = $('#fStatus').value;
    var kinds = $$('.fKind').filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    var near = $('#fNear').checked && state.center;
    var last = $('#fLast').checked;
    // i clienti del gestionale già collegati a un'attività della ricerca compaiono una volta sola (con la scheda della ricerca)
    var linked = {}; state.rows.forEach(function (p) { if (p.client_id) linked[p.client_id] = true; });
    var custs = ['aperte', 'tutte', 'cliente'].indexOf(st) >= 0 && !last ? state.custs.filter(function (c) {
      if (linked[c.id]) return false;
      if (near && c.lat != null && km(state.center, c) > state.radius) return false;   // senza indirizzo: sempre nella lista
      if (text && [c.name, c.address, c.contact, c.phone].join(' ').toLowerCase().indexOf(text) < 0) return false;
      return true;
    }) : [];
    return state.rows.filter(function (p) {
      if (kinds.indexOf(group(p)) < 0) return false;
      if (st === 'aperte' && !isOpen(p) && p.status !== 'cliente') return false;
      if (st === 'ricontattare' && !dueToday(p)) return false;
      if (st === 'visitare' && !(p.last_outcome === 'di_persona' && isOpen(p))) return false;
      if (st === 'gia_contattate' && p.status === 'da_contattare') return false;
      if (['aperte', 'tutte', 'ricontattare', 'visitare', 'gia_contattate'].indexOf(st) < 0 && p.status !== st) return false;
      if (last && state.newIds.indexOf(p.id) < 0) return false;
      if (near && km(state.center, p) > state.radius) return false;
      if (text && [p.name, p.address, p.category, p.notes, p.phone].join(' ').toLowerCase().indexOf(text) < 0) return false;
      return true;
    }).concat(custs).sort(withGiveUp(sorter()));
  }
  // in ogni ordine tranne quello alfabetico chi non risponde da 3 tentativi va in fondo
  function withGiveUp(cmp) {
    if (state.sort === 'alfa') return cmp;
    return function (a, b) { return (giveUp(a) ? 1 : 0) - (giveUp(b) ? 1 : 0) || cmp(a, b); };
  }
  function isNew(p) { return p.status === 'da_contattare' && state.newIds.indexOf(p.id) >= 0; }
  var coll = new Intl.Collator('it', { sensitivity: 'base', numeric: true, ignorePunctuation: true });
  function sorter() {
    var dist = function (p) { return state.center ? km(state.center, p) : 0; };
    var near = function (a, b) { return dist(a) - dist(b); };
    switch (state.sort) {
      case 'alfa': return function (a, b) { return coll.compare(a.name || '', b.name || ''); };
      case 'vicine': return near;
      case 'priorita': return function (a, b) { return priority(b) - priority(a) || near(a, b); };
      case 'recensioni': return function (a, b) { return (b.reviews || 0) - (a.reviews || 0) || near(a, b); };
      // senza sito e solo social prima (non hanno niente), poi i siti con più problemi
      case 'sito': return function (a, b) {
        var w = function (p) { return p.kind === 'sito_vecchio' ? (p.site_score || 0) : 100; };
        return w(b) - w(a) || near(a, b);
      };
      default:   // nuove dell'ultima ricerca, poi da ricontattare oggi, poi dalla più recente trovata
        return function (a, b) {
          var na = isNew(a) ? 0 : 1, nb = isNew(b) ? 0 : 1;
          if (na !== nb) return na - nb;
          var da = dueToday(a) ? 0 : 1, db = dueToday(b) ? 0 : 1;
          if (da !== db) return da - db;
          return String(b.first_seen_at).localeCompare(String(a.first_seen_at)) || near(a, b);
        };
    }
  }
  function refilter() { state.page = 0; render(); }
  ['#fText', '#fStatus', '#fNear', '#fLast'].forEach(function (s) { $(s).addEventListener('input', refilter); });
  $$('.fKind').forEach(function (c) { c.addEventListener('change', refilter); });
  // riquadri in alto: un clic mostra tutte le attività di quel gruppo (senza limite di raggio o criterio,
  // così il numero dell'elenco è lo stesso del riquadro); un secondo clic torna a «Da lavorare»
  $$('.adm-stat--btn').forEach(function (b) {
    b.addEventListener('click', function () {
      var f = b.getAttribute('data-filter');
      if ($('#fStatus').value === f) { $('#fStatus').value = 'aperte'; refilter(); return; }
      $('#fStatus').value = f;
      $('#fText').value = '';
      $('#fNear').checked = false;
      $('#fLast').checked = false;
      $$('.fKind').forEach(function (c) { c.checked = true; });
      refilter();
      $('#fStatus').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  /* ---------- elenco ---------- */
  function render() {
    var rows = state.rows;
    $('#stTodo').textContent = rows.filter(function (p) { return p.status === 'da_contattare'; }).length;
    $('#stDone').textContent = rows.filter(function (p) { return p.status !== 'da_contattare'; }).length;
    $('#stFollow').textContent = rows.filter(dueToday).length;
    $('#stNo').textContent = rows.filter(function (p) { return p.status === 'non_interessato'; }).length;
    $('#stClients').textContent = rows.filter(function (p) { return p.status === 'cliente'; }).length;

    $$('.adm-stat--btn').forEach(function (b) {
      var on = b.getAttribute('data-filter') === $('#fStatus').value;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    renderStats();
    var list = visible(), ul = $('#list');
    ul.textContent = '';
    var onMap = state.view === 'map', both = state.view === 'both';
    $('#mapBox').hidden = !(onMap || both);
    ul.hidden = onMap;
    $('#splitBox').classList.toggle('is-both', both);
    $('#boundsWrap').hidden = !both;
    renderTour();
    if ((onMap || both) && !skipMap) renderMap(list);
    skipMap = false;
    var near = $('#fNear').checked && state.center ? ' entro ' + state.radius + ' km da ' + state.center.label : '';
    if (onMap) {
      $('#listCount').textContent = list.length + ' attività sulla mappa' + near;
      pager(0);
      return;
    }
    // accanto alla mappa: solo quelle nella zona inquadrata
    var all = list.length;
    if (both && $('#fBounds').checked && map) list = list.filter(inView);
    state.listed = list;
    var pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (state.page >= pages) state.page = pages - 1;
    $('#listCount').textContent = both && list.length !== all ? list.length + ' di ' + all + ' attività nella zona della mappa' : list.length + ' attività' + near;
    if (!list.length) {
      ul.appendChild(el('li', { class: 'adm-empty', text: rows.length ? 'Nessuna attività con questi filtri.' : 'Ancora nessuna attività: fai una ricerca qui sopra.' }));
      pager(0, 0);
      return;
    }
    list.slice(state.page * PAGE, (state.page + 1) * PAGE).forEach(function (p) { ul.appendChild(card(p)); });
    if (pages > 1) $('#listCount').textContent += ' · pagina ' + (state.page + 1) + ' di ' + pages;
    pager(pages, list.length);
  }

  // pagine 1, 2, 3 … con le frecce; con tante pagine mostra la prima, l'ultima e quelle vicine
  function pager(pages) {
    var nav = $('#pager');
    nav.textContent = '';
    nav.hidden = pages <= 1;
    if (pages <= 1) return;
    function go(i) { state.page = i; skipMap = true; render(); $('#list').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    function btn(label, i, opts) {
      var b = el('button', { type: 'button', class: 'pill pill--sm' + (opts && opts.active ? ' is-active' : ''), text: label,
        'aria-label': opts && opts.aria, 'aria-current': opts && opts.active ? 'page' : null });
      b.disabled = i < 0 || i >= pages || (opts && opts.active);
      b.addEventListener('click', function () { go(i); });
      return b;
    }
    var cur = state.page;
    nav.appendChild(btn('‹', cur - 1, { aria: 'Pagina precedente' }));
    var last = -1;
    for (var i = 0; i < pages; i++) {
      if (i === 0 || i === pages - 1 || Math.abs(i - cur) <= 2) {
        if (last >= 0 && i - last > 1) nav.appendChild(el('span', { class: 'gap', text: '…' }));
        nav.appendChild(btn(String(i + 1), i, { active: i === cur, aria: 'Pagina ' + (i + 1) }));
        last = i;
      }
    }
    nav.appendChild(btn('›', cur + 1, { aria: 'Pagina successiva' }));
  }

  // scheda di un cliente del gestionale: contatti, mappa, giro e collegamento alla sua scheda
  function custCard(p) {
    var li = el('li', { class: 'adm-log__item rc-item rc-item--cust' + (inTour(p) ? ' is-tour' : ''), 'data-id': p.id });
    var dist = state.center && p.lat != null ? Math.round(km(state.center, p) * 10) / 10 : null;
    li.appendChild(el('div', { class: 'adm-log__row' }, [
      el('div', null, [
        el('strong', { class: 'rc-name', text: p.name }),
        el('span', { class: 'adm-sub-line', text: [p.contact, p.address || 'Indirizzo da aggiungere nella scheda del cliente'].filter(Boolean).join(' · ') })
      ]),
      el('div', { class: 'adm-badges rc-badges' }, [
        badge('Cliente del gestionale', 'ok'),
        badge((p.plan === 'piano_base' ? 'Base' : 'Completo') + (p.gift ? ' · regalo' : ''), 'muted'),
        p.lat == null ? badge('Non sulla mappa', 'warn') : null,
        dist != null ? badge(String(dist).replace('.', ',') + ' km', 'muted') : null
      ])
    ]));
    var links = el('div', { class: 'adm-actions rc-links' });
    if (p.phone) links.appendChild(el('a', { class: 'pill pill--sm', href: 'tel:' + p.phone.replace(/\s/g, ''), text: '☎ ' + p.phone }));
    var wa = mobile(p.phone);
    if (wa) links.appendChild(el('a', { class: 'pill pill--sm', href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
    if (safeUrl(p.website)) links.appendChild(el('a', { class: 'pill pill--sm', href: p.website, target: '_blank', rel: 'noopener noreferrer', text: 'Apri il sito' }));
    if (p.lat != null) links.appendChild(el('a', { class: 'pill pill--sm', href: 'https://www.google.com/maps/dir/?api=1&destination=' + p.lat + ',' + p.lng, target: '_blank', rel: 'noopener noreferrer', text: 'Indicazioni' }));
    links.appendChild(el('a', { class: 'pill pill--sm pill--solid', href: 'admin.html?cliente=' + encodeURIComponent(p.id), text: p.lat == null ? 'Apri il cliente e aggiungi l\u2019indirizzo' : 'Apri il cliente' }));
    if (p.lat != null) {
      var tb = el('button', { type: 'button', class: 'pill pill--sm' + (inTour(p) ? ' pill--solid' : ''), text: inTour(p) ? 'Nel giro ✓ (togli)' : 'Aggiungi al giro' });
      tb.addEventListener('click', function () { toggleTour(p); });
      links.appendChild(tb);
      if (state.view === 'both') {
        var sm = el('button', { type: 'button', class: 'pill pill--sm', text: 'Sulla mappa' });
        sm.addEventListener('click', function () { focusOnMap(p); });
        links.appendChild(sm);
      }
    }
    li.appendChild(links);
    return li;
  }

  function card(p) {
    if (p._cust) return custCard(p);
    var li = el('li', { class: 'adm-log__item rc-item' + (dueToday(p) ? ' is-due' : '') + (inTour(p) ? ' is-tour' : ''), 'data-id': p.id });
    var g = group(p);
    var dist = state.center ? Math.round(km(state.center, p) * 10) / 10 : null;

    li.appendChild(el('div', { class: 'adm-log__row' }, [
      el('div', null, [
        el('strong', { class: 'rc-name', text: p.name }),
        el('span', { class: 'adm-sub-line', text: [p.category, p.address].filter(Boolean).join(' · ') })
      ]),
      el('div', { class: 'adm-badges rc-badges' }, [
        isNew(p) ? badge('Nuova', 'ok') : null,
        badge(KIND[g][0], KIND[g][1]),
        badge(STATUS[p.status][0], STATUS[p.status][1]),
        dueToday(p) ? badge('Da ricontattare', 'warn-strong') : null,
        p.site_ok_now ? badge('Ora ha un sito', 'ok') : null,
        p.last_outcome === 'di_persona' && isOpen(p) ? badge('Da visitare', 'info') : null,
        p.attempts ? badge(p.attempts + (p.attempts === 1 ? ' tentativo' : ' tentativi') + (p.last_outcome === 'non_risponde' ? ', non risponde' : ''), giveUp(p) ? 'bad' : 'muted') : null,
        sinceLabel(p) ? badge(sinceLabel(p), 'muted') : null,
        dist != null ? badge(String(dist).replace('.', ',') + ' km', 'muted') : null,
        p.rating ? badge('★ ' + String(p.rating).replace('.', ',') + ' (' + (p.reviews || 0) + ')', 'muted') : null
      ])
    ]));

    if (p.site_issues && p.site_issues.length) li.appendChild(el('p', { class: 'rc-issues', text: p.site_issues.join(' · ') }));

    // contatti e link
    var links = el('div', { class: 'adm-actions rc-links' });
    if (p.phone) links.appendChild(el('a', { class: 'pill pill--sm', href: 'tel:' + p.phone.replace(/\s/g, ''), text: '☎ ' + p.phone }));
    var wa = mobile(p.phone), fixed = wa ? null : landline(p.phone);
    if (wa) links.appendChild(el('a', { class: 'pill pill--sm pill--solid', href: waHref(wa, p), target: '_blank', rel: 'noopener', text: 'WhatsApp con messaggio' }));
    else if (fixed) links.appendChild(el('a', { class: 'pill pill--sm', href: waHref(fixed, p), target: '_blank', rel: 'noopener', text: 'Prova WhatsApp sul fisso',
      title: 'Alcune attività usano WhatsApp Business sul numero fisso: se non c’è, WhatsApp te lo dice subito' }));
    var chat = safeUrl(p.website) ? socialChat(p) : null;
    if (chat) links.appendChild(socialPill('Scrivi su ' + chat.net, chat.href, p, 'pill pill--sm pill--solid'));
    if (safeUrl(p.website)) links.appendChild(el('a', { class: 'pill pill--sm', href: p.website, target: '_blank', rel: 'noopener noreferrer', text: g === 'sito_vecchio' ? 'Apri il sito' : 'Apri la pagina' }));
    if (safeUrl(p.maps_url)) links.appendChild(el('a', { class: 'pill pill--sm', href: p.maps_url, target: '_blank', rel: 'noopener noreferrer', text: 'Google Maps' }));
    var q = encodeURIComponent(p.name + ' ' + town(p));
    if (!chat || chat.net !== 'Instagram') links.appendChild(socialPill('Cerca Instagram', 'https://www.google.com/search?q=' + q + '+instagram', p));
    if (!chat || chat.net !== 'Facebook') links.appendChild(socialPill('Cerca Facebook', 'https://www.google.com/search?q=' + q + '+facebook', p));
    li.appendChild(links);

    // esito della telefonata con un tocco, ricontrollo del sito e passaggio a cliente
    var acts = el('div', { class: 'adm-actions rc-outcome' });
    if (isOpen(p)) {
      [['non_risponde', 'Non risponde'], ['richiamare', 'Da richiamare'], ['di_persona', 'Passare di persona']].forEach(function (o) {
        var b = el('button', { type: 'button', class: 'pill pill--sm', text: o[1],
          title: o[0] === 'richiamare' ? 'Segna la chiamata e mette il richiamo fra 2 giorni (la data si cambia sotto)' : 'Segna la chiamata nelle note' });
        b.addEventListener('click', function () { b.disabled = true; logCall(p, o[0]).finally(function () { b.disabled = false; }); });
        acts.appendChild(b);
      });
    }
    if (p.status !== 'cliente' && p.status !== 'non_interessato') {
      var rc = el('button', { type: 'button', class: 'pill pill--sm', text: 'Ricontrolla sito',
        title: 'Chiede di nuovo a Google se ha un sito (1 chiamata) prima di telefonare' });
      rc.addEventListener('click', function () { rc.disabled = true; recheck(p).finally(function () { rc.disabled = false; }); });
      acts.appendChild(rc);
    }
    if (p.client_id) acts.appendChild(el('a', { class: 'pill pill--sm pill--solid', href: 'admin.html?cliente=' + encodeURIComponent(p.client_id), text: 'Apri il cliente' }));
    else if (p.status !== 'non_interessato') {
      var mk = el('button', { type: 'button', class: 'pill pill--sm', text: 'È diventata cliente',
        title: 'La sposta in «Cliente» e la aggiunge in «Clienti e ticket» con nome, telefono e note' });
      mk.addEventListener('click', function () { mk.disabled = true; makeClient(p).finally(function () { mk.disabled = false; }); });
      acts.appendChild(mk);
    }
    var tb = el('button', { type: 'button', class: 'pill pill--sm' + (inTour(p) ? ' pill--solid' : ''), text: inTour(p) ? 'Nel giro ✓ (togli)' : 'Aggiungi al giro',
      title: 'Il giro di visite mette in ordine le attività da visitare e apre il percorso in Google Maps' });
    tb.addEventListener('click', function () { toggleTour(p); });
    acts.appendChild(tb);
    if (state.view === 'both') {
      var sm = el('button', { type: 'button', class: 'pill pill--sm', text: 'Sulla mappa' });
      sm.addEventListener('click', function () { focusOnMap(p); });
      acts.appendChild(sm);
    }
    if (p.status !== 'non_interessato' && p.status !== 'cliente') {
      var fa = el('button', { type: 'button', class: 'pill pill--sm', text: 'Fissa appuntamento', title: 'Apre il calendario degli appuntamenti con questa attività già scritta' });
      fa.addEventListener('click', function () { apFrom(p); });
      acts.appendChild(fa);
    }
    if (acts.childNodes.length) li.appendChild(acts);

    // stato del contatto, ricontatto e (per chi non ha un sito) social controllati a mano
    var st = el('select', { class: 'adm-input adm-input--auto adm-input--sm', 'aria-label': 'Stato di ' + p.name, 'data-tone': STATUS[p.status][1] });
    Object.keys(STATUS).forEach(function (k) { st.appendChild(el('option', { value: k, text: STATUS[k][0] })); });
    st.value = p.status;
    var when = el('input', { class: 'adm-input adm-input--auto adm-input--sm', type: 'date', 'aria-label': 'Ricontattare il', value: p.follow_up_on || '' });
    var whenWrap = el('label', { class: 'rc-when' }, ['Ricontattare il ', when]);
    whenWrap.hidden = !(p.status === 'interessato_futuro' || (p.follow_up_on && p.status === 'contattato'));
    st.addEventListener('change', function () {
      var fu = null;
      if (st.value === 'interessato_futuro') {
        if (!when.value) { var d = new Date(); d.setMonth(d.getMonth() + 3); when.value = d.toISOString().slice(0, 10); }   // di solito dopo qualche mese
        fu = when.value;
      }
      setStatus(p, st.value, fu);
    });
    when.addEventListener('change', function () {
      if (p.status === 'contattato') {
        if (when.value) setStatus(p, 'contattato', when.value);
        else save(p, { follow_up_on: null }, 'Richiamo tolto');
      } else setStatus(p, 'interessato_futuro', when.value || null);
    });
    var row = el('div', { class: 'adm-actions rc-status' }, [el('label', { class: 'rc-when' }, ['Sezione ', st]), whenWrap]);

    if (p.kind === 'nessun_sito') {
      var soc = el('select', { class: 'adm-input adm-input--auto adm-input--sm', 'aria-label': 'Social di ' + p.name });
      [['', 'Social: da controllare'], ['no', 'Nessun social'], ['si', 'Ha i social']].forEach(function (o) {
        soc.appendChild(el('option', { value: o[0], text: o[1] }));
      });
      soc.value = p.has_social === true ? 'si' : p.has_social === false ? 'no' : '';
      soc.addEventListener('change', function () {
        save(p, { has_social: soc.value === '' ? null : soc.value === 'si' }, soc.value === 'si' ? 'Spostata in «Solo social»' : 'Social aggiornati');
      });
      row.appendChild(soc);
    }
    row.appendChild(el('span', { class: 'adm-hint', text: p.contacted_at ? 'Primo contatto: ' + fmtDate(p.contacted_at) : 'Trovata il ' + fmtDate(p.first_seen_at) }));
    li.appendChild(row);

    // note
    var notes = el('textarea', { class: 'adm-input rc-notes', rows: '2', maxlength: '5000', placeholder: 'Note: con chi hai parlato, cosa ha detto, quando richiamare…', 'aria-label': 'Note su ' + p.name });
    notes.value = p.notes || '';
    notes.addEventListener('change', function () { save(p, { notes: notes.value }, 'Note salvate'); });
    li.appendChild(notes);
    return li;
  }

  async function save(p, patch, msg) {
    var r = await sb.from('prospects').update(patch).eq('id', p.id).select().single();
    if (r.error) { toast('Non salvato: ' + r.error.message, true); return; }
    Object.assign(p, r.data);
    toast(msg);
    render();
  }
  // «Cliente»: oltre allo stato crea (o ritrova) la scheda in «Clienti e ticket» e la collega
  async function makeClient(p) {
    var had = !!p.client_id;
    var r = await sb.rpc('prospect_make_client', { p_id: p.id });
    if (r.error) { toast('Non salvato: ' + r.error.message, true); render(); return; }
    Object.assign(p, r.data);
    render();
    toast('«' + p.name + '» è cliente' + (had ? '' : ': aggiunta in «Clienti e ticket», completa piano e pagamento da «Apri il cliente»'));
  }
  async function setStatus(p, status, followUp) {
    if (status === 'cliente') return makeClient(p);
    var r = await sb.rpc('prospect_set_status', { p_id: p.id, p_status: status, p_follow_up: followUp });
    if (r.error) { toast('Non salvato: ' + r.error.message, true); return; }
    Object.assign(p, r.data);
    render();
    // se con il filtro attuale non si vede più, lo dice e indica il riquadro dove ritrovarla
    var still = visible().indexOf(p) >= 0;
    toast('Spostata in «' + STATUS[p.status][0] + '»' + (still ? '' : ': la trovi cliccando ' +
      ({ da_contattare: '«da contattare»', non_interessato: '«non interessate»' }[p.status] || '«già contattate»') + ' in alto'));
  }
  var OUTCOME = { non_risponde: 'Non risponde', richiamare: 'Da richiamare', di_persona: 'Passare di persona' };
  async function logCall(p, outcome) {
    var r = await sb.rpc('prospect_log_call', { p_id: p.id, p_outcome: outcome, p_follow_up: null });
    if (r.error) { toast('Non salvato: ' + r.error.message, true); return; }
    Object.assign(p, r.data);
    toast(OUTCOME[outcome] + ' · tentativo ' + p.attempts + (outcome === 'richiamare' ? ', richiamo il ' + fmtDate(p.follow_up_on) : '') +
      (giveUp(p) ? ': va in fondo all\'elenco' : ''));
    render();
  }
  async function recheck(p) {
    if (!window.confirm('Ricontrollo «' + p.name + '» su Google: usa 1 chiamata. Continuo?')) return;
    try {
      var d = await callFn({ action: 'recheck', id: p.id });
      addCalls(1);
      if (d.prospect) Object.assign(p, d.prospect);
      toast({
        ancora_senza: 'Ancora senza un sito a posto: puoi chiamare',
        chiusa: 'Su Google risulta chiusa: segnata come non interessata',
        sito_ok: 'Ora ha un sito a posto: tolta da quelle da lavorare',
        non_controllato: 'Ha un sito ma non si riesce ad aprire: controllalo a mano'
      }[d.esito] || 'Ricontrollata');
      render();
    } catch (e) { toast('Ricontrollo non riuscito: ' + e.message, true); }
  }

  /* ---------- statistiche per mestiere ---------- */
  function renderStats() {
    renderConv();
    var by = {};
    state.rows.forEach(function (p) {
      var k = (p.search_query || p.category || 'altro').toLowerCase();
      var s = by[k] || (by[k] = { name: k, tot: 0, cont: 0, int: 0, cli: 0, no: 0 });
      s.tot++;
      if (p.status !== 'da_contattare') s.cont++;
      if (p.status === 'interessato_futuro') s.int++;
      if (p.status === 'cliente') s.cli++;
      if (p.status === 'non_interessato') s.no++;
    });
    var list = Object.keys(by).map(function (k) { return by[k]; })
      .sort(function (a, b) { return b.cli - a.cli || b.int - a.int || b.cont - a.cont || b.tot - a.tot; });
    var body = $('#statsBody'); body.textContent = '';
    $('#statsSum').textContent = '· ' + list.length + (list.length === 1 ? ' mestiere' : ' mestieri');
    list.forEach(function (s) {
      var rate = s.cont ? Math.round((s.int + s.cli) * 100 / s.cont) + '%' : '–';
      body.appendChild(el('tr', null, [s.name, s.tot, s.cont, s.int, s.cli, s.no, rate].map(function (v, i) {
        return el(i ? 'td' : 'th', { scope: i ? null : 'row', text: String(v) });
      })));
    });
  }

  /* ---------- mappa (OpenStreetMap con Leaflet, caricato solo quando serve) ---------- */
  var map = null, mapLayer = null, tourLayer = null, markers = {}, mapFitKey = null, skipMap = false;
  var KIND_COLOR = { nessun_sito: '#ef4444', solo_social: '#f59e0b', sito_vecchio: '#38bdf8' }, CLIENT_COLOR = '#a78bfa';
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (loadLeaflet.p) return loadLeaflet.p;
    loadLeaflet.p = new Promise(function (ok, ko) {
      var css = el('link', { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
        integrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', crossorigin: 'anonymous' });
      var js = el('script', { src: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
        integrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=', crossorigin: 'anonymous' });
      js.onload = function () { ok(); };
      js.onerror = function () { loadLeaflet.p = null; ko(new Error('mappa non caricata')); };
      document.head.appendChild(css);
      document.head.appendChild(js);
    });
    return loadLeaflet.p;
  }
  function popup(p) {
    var box = el('div', { class: 'rc-pop' }, [
      el('strong', { text: p.name }),
      el('div', { text: [p.category, p.address].filter(Boolean).join(' · ') }),
      el('div', { text: KIND[group(p)][0] + ' · ' + STATUS[p.status][0] })
    ]);
    var links = el('div', { class: 'rc-pop__links' });
    if (p.phone) links.appendChild(el('a', { href: 'tel:' + p.phone.replace(/\s/g, ''), text: '☎ ' + p.phone }));
    var wa = mobile(p.phone);
    if (wa) links.appendChild(el('a', { href: p._cust ? 'https://wa.me/' + wa : waHref(wa, p), target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
    var pc = !p._cust && safeUrl(p.website) ? socialChat(p) : null;
    if (pc) links.appendChild(socialPill('Scrivi su ' + pc.net, pc.href, p, ''));
    if (safeUrl(p.maps_url)) links.appendChild(el('a', { href: p.maps_url, target: '_blank', rel: 'noopener noreferrer', text: 'Google Maps' }));
    links.appendChild(el('a', { href: 'https://www.google.com/maps/dir/?api=1&destination=' + p.lat + ',' + p.lng, target: '_blank', rel: 'noopener noreferrer', text: 'Indicazioni' }));
    box.appendChild(links);
    var acts = el('div', { class: 'rc-pop__links' });
    var t = el('button', { type: 'button', class: 'rc-pop__btn', text: inTour(p) ? 'Togli dal giro' : 'Aggiungi al giro' });
    t.addEventListener('click', function () { map.closePopup(); toggleTour(p); });
    acts.appendChild(t);
    if (p.client_id) acts.appendChild(el('a', { href: 'admin.html?cliente=' + encodeURIComponent(p.client_id), text: 'Apri il cliente' }));
    if (state.view === 'both') {
      var go = el('button', { type: 'button', class: 'rc-pop__btn', text: 'Vai alla scheda' });
      go.addEventListener('click', function () { showCard(p); });
      acts.appendChild(go);
    }
    box.appendChild(acts);
    return box;
  }
  // la scheda nell'elenco accanto alla mappa: la cerca anche nelle altre pagine
  function showCard(p) {
    var li = $('#list').querySelector('[data-id="' + p.id + '"]');
    if (!li) {
      var i = state.listed.indexOf(p);
      if (i < 0) return;
      state.page = Math.floor(i / PAGE); skipMap = true; render();
      li = $('#list').querySelector('[data-id="' + p.id + '"]');
    }
    if (!li) return;
    li.scrollIntoView({ behavior: 'smooth', block: 'start' });
    li.classList.add('is-focus');
    setTimeout(function () { li.classList.remove('is-focus'); }, 2200);
  }
  function focusOnMap(p) {
    if (!map || p.lat == null) return;
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16));
    var m = markers[p.id];
    if (m) m.openPopup();
  }
  // cambia solo quando cambiano i filtri: allora la mappa si centra sulle attività, altrimenti resta dove l'hai portata
  function fitKey() {
    return JSON.stringify([$('#fText').value, $('#fStatus').value, $$('.fKind').map(function (c) { return c.checked; }),
      $('#fNear').checked, $('#fLast').checked, state.center && [state.center.lat, state.center.lng, state.radius], state.view]);
  }
  async function renderMap(list) {
    try { await loadLeaflet(); } catch (e) { toast('Mappa non caricata: controlla la connessione', true); return; }
    var L = window.L;
    if (!map) {
      map = L.map('map', { scrollWheelZoom: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
      // accanto all'elenco: spostando la mappa l'elenco mostra le attività della zona inquadrata
      map.on('moveend', function () {
        if (state.view === 'both' && $('#fBounds').checked) { state.page = 0; skipMap = true; render(); }
      });
    }
    if (mapLayer) mapLayer.remove();
    mapLayer = L.layerGroup().addTo(map);
    markers = {};
    var pts = [];
    if (state.center) {
      L.circle([state.center.lat, state.center.lng], { radius: state.radius * 1000, color: '#94a3b8', weight: 1, fill: false, interactive: false }).addTo(mapLayer);
      pts.push([state.center.lat, state.center.lng]);
    }
    list.slice(0, 2000).forEach(function (p) {
      if (p.lat == null || p.lng == null) return;
      var due = dueToday(p);
      markers[p.id] = L.circleMarker([p.lat, p.lng], { radius: due ? 8 : 6, color: due ? '#fff' : '#0b1220', weight: due ? 2 : 1,
        fillColor: p.status === 'cliente' ? CLIENT_COLOR : KIND_COLOR[group(p)], fillOpacity: p.status === 'da_contattare' || p.status === 'cliente' ? 0.95 : 0.5 })
        .bindPopup(function () { return popup(p); }).addTo(mapLayer);
      pts.push([p.lat, p.lng]);
    });
    drawTour();
    $('#mapNote').textContent = list.length > 2000 ? 'Sulla mappa le prime 2000 di ' + list.length + ': restringi i filtri.' : '';
    var key = fitKey();
    setTimeout(function () {
      map.invalidateSize();
      if (key === mapFitKey) return;
      mapFitKey = key;
      if (pts.length) map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 });
      else map.setView([44.2, 12.1], 9);
    }, 0);
  }
  function inView(p) {
    if (!map || p.lat == null) return true;
    return map.getBounds().contains([p.lat, p.lng]);
  }
  function viewButtons() {
    [['list', '#viewList'], ['map', '#viewMap'], ['both', '#viewBoth']].forEach(function (x) {
      $(x[1]).classList.toggle('is-active', state.view === x[0]);
      $(x[1]).setAttribute('aria-pressed', String(state.view === x[0]));
    });
  }
  viewButtons();
  function setView(v) {
    state.view = v;
    viewButtons();
    mapFitKey = null; state.page = 0;
    try { localStorage.setItem(VIEW_STORE, v); } catch (e) { /* niente */ }
    render();
  }
  $('#viewList').addEventListener('click', function () { setView('list'); });
  $('#viewMap').addEventListener('click', function () { setView('map'); });
  $('#viewBoth').addEventListener('click', function () { setView('both'); });
  $('#fBounds').addEventListener('change', function () { state.page = 0; skipMap = true; render(); });

  /* ---------- giro di visite ---------- */
  var tour = { ids: [], start: 'zona', here: null };
  try { var tSaved = JSON.parse(localStorage.getItem(TOUR_STORE) || '{}') || {}; tour.ids = tSaved.ids || []; tour.start = tSaved.start || 'zona'; } catch (e) { /* niente */ }
  $('#tourStart').value = tour.start;
  function tourSave() { localStorage.setItem(TOUR_STORE, JSON.stringify({ ids: tour.ids, start: tour.start })); }
  function inTour(p) { return tour.ids.indexOf(p.id) >= 0; }
  function tourStops() {
    var by = {}; state.rows.concat(state.custs).forEach(function (p) { by[p.id] = p; });
    return tour.ids.map(function (id) { return by[id]; }).filter(function (p) { return p && p.lat != null; });
  }
  function tourOrigin() {
    if (tour.start === 'qui') return tour.here;
    return state.center ? { lat: state.center.lat, lng: state.center.lng, label: 'il centro di ' + state.center.label } : null;
  }
  function toggleTour(p) {
    if (inTour(p)) { tour.ids = tour.ids.filter(function (id) { return id !== p.id; }); toast(p.name + ' tolta dal giro'); }
    else { tour.ids.push(p.id); toast(p.name + ' aggiunta al giro (' + tour.ids.length + (tour.ids.length === 1 ? ' tappa)' : ' tappe)')); }
    tourSave(); skipMap = true; render(); drawTour();
  }
  // percorso più corto (in linea d'aria) che parte dall'origine e passa da tutte le tappe:
  // prima la tappa più vicina ogni volta, poi si migliora invertendo i tratti che si incrociano (2-opt)
  function shortest(origin, stops) {
    var left = stops.slice(), path = [], cur = origin || null;
    if (!cur) { cur = left.shift(); path.push(cur); }
    while (left.length) {
      var bi = 0;
      for (var i = 1; i < left.length; i++) if (km(cur, left[i]) < km(cur, left[bi])) bi = i;
      cur = left.splice(bi, 1)[0]; path.push(cur);
    }
    var pts = origin ? [origin].concat(path) : path, first = origin ? 1 : 0, better = true, loops = 0;
    while (better && loops++ < 200) {
      better = false;
      for (var a = first; a < pts.length - 1; a++) {
        for (var b = a + 1; b < pts.length; b++) {
          var before = (a > 0 ? km(pts[a - 1], pts[a]) : 0) + (b < pts.length - 1 ? km(pts[b], pts[b + 1]) : 0);
          var after = (a > 0 ? km(pts[a - 1], pts[b]) : 0) + (b < pts.length - 1 ? km(pts[a], pts[b + 1]) : 0);
          if (after < before - 1e-9) {
            pts = pts.slice(0, a).concat(pts.slice(a, b + 1).reverse(), pts.slice(b + 1)); better = true;
          }
        }
      }
    }
    return origin ? pts.slice(1) : pts;
  }
  function here() {
    return new Promise(function (ok, ko) {
      if (!navigator.geolocation) { ko(new Error('posizione non disponibile')); return; }
      navigator.geolocation.getCurrentPosition(function (pos) {
        tour.here = { lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'la tua posizione' }; ok(tour.here);
      }, function () { ko(new Error('posizione non concessa')); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 300000 });
    });
  }
  $('#tourStart').addEventListener('change', async function () {
    tour.start = this.value; tourSave();
    if (tour.start === 'qui' && !tour.here) {
      try { await here(); toast('Posizione trovata: premi «Ordina il percorso più corto»'); }
      catch (e) { toast('Non riesco a leggere la tua posizione: consenti la posizione al browser', true); }
    }
    renderTour(); drawTour();
  });
  $('#tourSort').addEventListener('click', async function () {
    var stops = tourStops();
    if (stops.length < 2) { toast('Aggiungi almeno 2 tappe al giro', true); return; }
    if (tour.start === 'qui' && !tour.here) {
      try { await here(); } catch (e) { toast('Non riesco a leggere la tua posizione: parto dalla prima tappa', true); }
    }
    var before = tourKm();
    tour.ids = shortest(tourOrigin(), stops).map(function (p) { return p.id; });
    tourSave(); renderTour(); drawTour();
    var after = tourKm();
    toast('Giro ordinato: circa ' + fmtKm(after) + ' in linea d’aria' + (before - after > 0.5 ? ' (' + fmtKm(before - after) + ' in meno)' : ''));
  });
  $('#tourClear').addEventListener('click', function () {
    if (!tour.ids.length || !confirm('Svuotare il giro di visite (' + tour.ids.length + ' tappe)?')) return;
    tour.ids = []; tourSave(); skipMap = true; render(); drawTour();
  });
  function showTourOnMap() {
    var pts = tourStops().map(function (p) { return [p.lat, p.lng]; }), o = tourOrigin();
    if (o) pts.unshift([o.lat, o.lng]);
    if (map && pts.length) map.fitBounds(pts, { padding: [32, 32], maxZoom: 16 });
    $('#mapBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('#tourShow').addEventListener('click', function () {
    if (state.view === 'list') setView('both');
    afterMap(showTourOnMap);
  });
  // aspetta che la mappa sia pronta (la prima volta Leaflet si carica da internet)
  function afterMap(fn) {
    var n = 0;
    (function wait() { if (map && mapFitKey) { setTimeout(fn, 50); return; } if (n++ < 60) setTimeout(wait, 100); })();
  }
  function fmtKm(n) { return (Math.round(n * 10) / 10).toLocaleString('it-IT') + ' km'; }
  function tourKm() {
    var s = tourStops(), o = tourOrigin(), t = 0;
    s.forEach(function (p, i) { var prev = i ? s[i - 1] : o; if (prev) t += km(prev, p); });
    return t;
  }
  function gmapsLeg(origin, stops) {
    var u = 'https://www.google.com/maps/dir/?api=1&travelmode=driving';
    var last = stops[stops.length - 1], mid = stops.slice(0, -1);
    if (origin) u += '&origin=' + origin.lat + ',' + origin.lng;
    u += '&destination=' + last.lat + ',' + last.lng + (last.place_id ? '&destination_place_id=' + encodeURIComponent(last.place_id) : '');
    if (mid.length) {
      u += '&waypoints=' + encodeURIComponent(mid.map(function (p) { return p.lat + ',' + p.lng; }).join('|'));
      if (mid.every(function (p) { return p.place_id; })) u += '&waypoint_place_ids=' + encodeURIComponent(mid.map(function (p) { return p.place_id; }).join('|'));
    }
    return u;
  }
  function renderTour() {
    var box = $('#tourBox'), stops = tourStops(), o = tourOrigin();
    box.hidden = !stops.length;
    if (!stops.length) return;
    $('#tourTitle').textContent = 'Giro di visite · ' + stops.length + (stops.length === 1 ? ' tappa' : ' tappe');
    $('#tourInfo').textContent = 'Circa ' + fmtKm(tourKm()) + ' in linea d’aria' +
      (o ? ' partendo da ' + o.label : tour.start === 'qui' ? ' (posizione non ancora letta)' : ' dalla prima tappa') +
      '. Su strada saranno di più: il percorso vero te lo dà Google Maps.';
    var ol = $('#tourList'); ol.textContent = '';
    stops.forEach(function (p, i) {
      var prev = i ? stops[i - 1] : o;
      var up = el('button', { type: 'button', class: 'pill pill--sm', text: '↑', 'aria-label': 'Sposta prima ' + p.name });
      var down = el('button', { type: 'button', class: 'pill pill--sm', text: '↓', 'aria-label': 'Sposta dopo ' + p.name });
      var rm = el('button', { type: 'button', class: 'pill pill--sm', text: 'Togli', 'aria-label': 'Togli ' + p.name + ' dal giro' });
      var name = el('button', { type: 'button', class: 'adm-link rc-tour__name', text: p.name });
      up.disabled = i === 0; down.disabled = i === stops.length - 1;
      function move(d) {
        var ids = stops.map(function (x) { return x.id; }), j = i + d;
        ids[i] = ids[j]; ids[j] = p.id; tour.ids = ids; tourSave(); renderTour(); drawTour();
      }
      up.addEventListener('click', function () { move(-1); });
      down.addEventListener('click', function () { move(1); });
      rm.addEventListener('click', function () { toggleTour(p); });
      name.addEventListener('click', function () {
        if (state.view === 'list') setView('both');
        afterMap(function () { focusOnMap(p); $('#mapBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      });
      ol.appendChild(el('li', null, [
        el('span', { class: 'rc-tour__n', text: String(i + 1) }),
        el('div', { class: 'rc-tour__what' }, [name, el('span', { class: 'adm-sub-line', text: [p.address, p.phone].filter(Boolean).join(' · ') })]),
        el('span', { class: 'adm-muted rc-tour__km', text: prev ? '+' + fmtKm(km(prev, p)) : '' }),
        el('div', { class: 'adm-actions' }, [up, down, rm])
      ]));
    });
    // Google Maps apre al massimo 10 tappe per volta (9 intermedie + arrivo): i giri lunghi si dividono in tratti
    var links = $('#tourLinks'); links.textContent = '';
    var LEG = 10;
    for (var k = 0; k < stops.length; k += LEG) {
      var part = stops.slice(k, k + LEG), from = k ? stops[k - 1] : (tour.start === 'qui' ? null : o);
      var label = stops.length <= LEG ? 'Apri il percorso in Google Maps' : 'Tappe ' + (k + 1) + '–' + (k + part.length) + ' in Google Maps';
      links.appendChild(el('a', { class: 'pill pill--sm' + (k ? '' : ' pill--solid'), href: gmapsLeg(from, part), target: '_blank', rel: 'noopener noreferrer', text: label }));
    }
    if (stops.length > LEG) links.appendChild(el('span', { class: 'adm-hint', text: 'Google Maps accetta 10 tappe per volta: finito un tratto apri il successivo. Dal telefono le tappe intermedie possono essere meno: se ne mancano, apri il tratto dal computer o dividi il giro.' }));
    else if (tour.start === 'qui') links.appendChild(el('span', { class: 'adm-hint', text: 'Google Maps parte da dove sei in quel momento.' }));
  }
  function drawTour() {
    if (!map || !window.L) return;
    var L = window.L;
    if (tourLayer) tourLayer.remove();
    tourLayer = L.layerGroup().addTo(map);
    var stops = tourStops(), o = tourOrigin();
    if (!stops.length) return;
    var line = stops.map(function (p) { return [p.lat, p.lng]; });
    if (o) line.unshift([o.lat, o.lng]);
    L.polyline(line, { color: '#22c55e', weight: 3, opacity: 0.8, dashArray: '6 6', interactive: false }).addTo(tourLayer);
    stops.forEach(function (p, i) {
      L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'rc-tour-pin', html: String(i + 1), iconSize: [24, 24], iconAnchor: [12, 12] }),
        keyboard: false, zIndexOffset: 1000 }).bindPopup(function () { return popup(p); }).addTo(tourLayer);
    });
  }

  /* ---------- appuntamenti ---------- */
  var dayKeyAp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });
  var dfHourAp = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
  var dfLongAp = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  var dfMonthAp = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  var ap = { list: [], month: todayIso().slice(0, 7), day: todayIso(), editing: null };
  function apDate(k) { return new Date(k + 'T12:00:00Z'); }
  function apAdd(k, n) { var d = apDate(k); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function cap(t) { return t.replace(/^./, function (c) { return c.toUpperCase(); }); }
  // giorno e ora scritti in Italia → istante esatto (anche con l'ora legale)
  function romeInstant(day, time) {
    var guess = new Date(day + 'T' + time + ':00Z');
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(guess);
    var g = {}; parts.forEach(function (p) { g[p.type] = p.value; });
    var shown = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour, +g.minute);
    return new Date(guess.getTime() - (shown - guess.getTime())).toISOString();
  }

  async function loadAppts() {
    var all = [], STEP = 1000;
    for (var from = 0; from < 20000; from += STEP) {
      var r = await sb.from('appointments').select('*').order('starts_at').order('id').range(from, from + STEP - 1);
      if (r.error) { toast('Appuntamenti non caricati: ' + r.error.message, true); return; }
      all = all.concat(r.data || []);
      if (!r.data || r.data.length < STEP) break;
    }
    ap.list = all.map(function (a) { a.day = dayKeyAp.format(new Date(a.starts_at)); return a; });
    renderAppts();
  }
  function apOfDay(k) { return ap.list.filter(function (a) { return a.day === k; }); }
  function prospectOf(a) { return a.prospect_id && state.rows.filter(function (p) { return p.id === a.prospect_id; })[0]; }

  function renderAppts() { renderApCal(); renderApDay(); renderApNext(); renderConv(); }

  function renderApNext() {
    var now = new Date().toISOString();
    var next = ap.list.filter(function (a) { return !a.done && a.starts_at >= now; });
    var today = apOfDay(todayIso()).filter(function (a) { return !a.done; }).length;
    $('#apNextHint').textContent = (today ? 'Oggi: ' + today + (today === 1 ? ' appuntamento' : ' appuntamenti') + ' · ' : '') +
      (next.length ? 'Prossimo: ' + fmtDate(next[0].day) + ' alle ' + dfHourAp.format(new Date(next[0].starts_at)) + ' con ' + next[0].title : 'Nessun appuntamento in programma');
  }

  function renderApCal() {
    var ym = ap.month, first = ym + '-01', today = todayIso();
    $('#apMonth').textContent = cap(dfMonthAp.format(apDate(first)));
    var grid = $('#apGrid'); grid.textContent = '';
    ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].forEach(function (d) { grid.appendChild(el('span', { class: 'adm-rev__wd', role: 'columnheader', text: d })); });
    var lead = (apDate(first).getUTCDay() + 6) % 7;
    for (var i = 0; i < lead; i++) grid.appendChild(el('span', { class: 'adm-rev__blank', 'aria-hidden': 'true' }));
    for (var k = first; k.slice(0, 7) === ym; k = apAdd(k, 1)) {
      var as = apOfDay(k), open = as.filter(function (a) { return !a.done; }).length;
      var btn = el('button', {
        type: 'button', role: 'gridcell',
        class: 'adm-rev__d' + (k === today ? ' is-today' : '') + (k === ap.day ? ' is-sel' : '') + (as.length ? ' has-pay' : '') + (k < today ? ' is-past' : ''),
        'aria-pressed': String(k === ap.day),
        'aria-label': dfLongAp.format(apDate(k)) + (as.length ? ': ' + as.length + (as.length === 1 ? ' appuntamento' : ' appuntamenti') : '')
      }, [
        el('span', { class: 'adm-rev__n', text: String(Number(k.slice(8))) }),
        as.length ? el('span', { class: 'adm-rev__amt', text: dfHourAp.format(new Date(as[0].starts_at)) }) : null,
        as.length ? el('span', { class: 'adm-rev__cnt' }, [String(as.length), el('span', { class: 'adm-rev__cntl', text: as.length === 1 ? ' app.' : ' app.' })]) : null,
        open ? el('span', { class: 'adm-rev__dots', 'aria-hidden': 'true' }, [el('span', { class: 'adm-rev__dot rc-appt__dot' })]) : null
      ]);
      (function (day) { btn.addEventListener('click', function () { apPick(day); }); })(k);
      grid.appendChild(btn);
    }
  }
  function apPick(day) {
    ap.day = day; ap.month = day.slice(0, 7);
    if (!ap.editing) $('#apDate').value = day;
    renderApCal(); renderApDay();
  }

  function renderApDay() {
    var k = ap.day, list = $('#apList'); list.textContent = '';
    var as = apOfDay(k);
    $('#apDayTitle').textContent = cap(dfLongAp.format(apDate(k))) + (as.length ? ' · ' + as.length + (as.length === 1 ? ' appuntamento' : ' appuntamenti') : '');
    if (!as.length) { list.appendChild(el('li', { class: 'adm-muted rc-appt__empty', text: 'Nessun appuntamento in questo giorno.' })); return; }
    as.forEach(function (a) {
      var start = new Date(a.starts_at), end = new Date(start.getTime() + a.duration_min * 60000);
      var p = prospectOf(a);
      var info = el('div', { class: 'rc-appt__info' }, [
        el('strong', { text: a.title }),
        p ? el('span', { class: 'adm-sub-line', text: [p.category, STATUS[p.status] ? STATUS[p.status][0] : null].filter(Boolean).join(' · ') }) : null,
        a.place ? el('a', { class: 'adm-sub-line', href: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a.place), target: '_blank', rel: 'noopener noreferrer', text: '📍 ' + a.place }) : null,
        a.phone ? el('a', { class: 'adm-sub-line', href: 'tel:' + a.phone.replace(/\s/g, ''), text: '☎ ' + a.phone }) : null,
        a.notes ? el('p', { class: 'rc-appt__notes', text: a.notes }) : null
      ]);
      var done = el('button', { type: 'button', class: 'pill pill--sm' + (a.done ? ' pill--solid' : ''), 'aria-pressed': String(!!a.done), text: a.done ? '✓ Fatto' : 'Segna fatto' });
      done.addEventListener('click', function () { apUpdate(a, { done: !a.done }, a.done ? 'Di nuovo da fare' : 'Appuntamento fatto'); });
      var edit = el('button', { type: 'button', class: 'pill pill--sm', text: 'Modifica' });
      edit.addEventListener('click', function () { apEdit(a); });
      var del = el('button', { type: 'button', class: 'pill pill--sm', text: 'Elimina' });
      del.addEventListener('click', function () { apDelete(a); });
      // esito: con «Firmato» si apre la scheda del nuovo cliente già compilata
      var oc = el('select', { class: 'adm-input adm-input--auto adm-input--sm rc-appt__outcome', 'aria-label': 'Esito dell\u2019appuntamento' },
        [['', 'Esito…'], ['firmato', 'Firmato'], ['ci_pensa', 'Ci pensa'], ['no', 'Non interessato']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
      oc.value = a.outcome || '';
      oc.addEventListener('change', async function () {
        var v = oc.value || null;
        await apUpdate(a, { outcome: v, outcome_at: v ? new Date().toISOString() : null, done: v ? true : a.done }, v ? 'Esito: ' + oc.options[oc.selectedIndex].text : 'Esito tolto');
        if (v === 'firmato' && confirm('Contratto firmato con ' + a.title + '! Apro la scheda del nuovo cliente già compilata?')) {
          location.href = p ? 'admin.html?da_ricerca=' + encodeURIComponent(p.id)
            : 'admin.html?nuovo=' + encodeURIComponent(a.title) + (a.phone ? '&tel=' + encodeURIComponent(a.phone) : '');
        }
      });
      list.appendChild(el('li', { class: 'rc-appt__item' + (a.done ? ' is-done' : '') }, [
        el('span', { class: 'rc-appt__time', text: dfHourAp.format(start) + '–' + dfHourAp.format(end) }),
        info,
        el('div', { class: 'adm-actions rc-appt__acts' }, [oc, done, edit, del])
      ]));
    });
  }

  /* ---------- da contatto a cliente ---------- */
  function renderConv() {
    var body = $('#convBody'); if (!body) return;
    var per = $('#convPeriod').value, today = todayIso(), from = '0000-01-01';
    if (per === 'month') from = today.slice(0, 7) + '-01';
    else if (per === '3m') from = apAdd(today, -91);
    else if (per === 'year') from = today.slice(0, 4) + '-01-01';
    var nowIso = new Date().toISOString();
    var contacted = state.rows.filter(function (p) { return p.contacted_at && dayKeyAp.format(new Date(p.contacted_at)) >= from; }).length;
    // appuntamenti già passati (o segnati fatti / con un esito) nel periodo
    var met = ap.list.filter(function (a) { return a.day >= from && a.day <= today && (a.done || a.outcome || a.starts_at <= nowIso); });
    var count = function (o) { return met.filter(function (a) { return a.outcome === o; }).length; };
    var signed = count('firmato'), think = count('ci_pensa'), no = count('no'), open = met.length - signed - think - no;
    var pct = function (a, b) { return b ? Math.round(a / b * 100) + '%' : '–'; };
    var stat = function (label, n, hint) { return el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: label }), el('span', { class: 'adm-stat__n', text: String(n) }), el('span', { class: 'adm-hint', text: hint })]); };
    body.textContent = '';
    body.appendChild(el('div', { class: 'rc-conv__flow' }, [
      stat('Attività contattate', contacted, 'telefonate o visite segnate nella ricerca'),
      stat('Appuntamenti fatti', met.length, pct(met.length, contacted) + ' delle contattate'),
      stat('Contratti firmati', signed, pct(signed, met.length) + ' degli appuntamenti · ' + think + ' ci pensano, ' + no + ' no'),
      stat('Da contatto a cliente', pct(signed, contacted), signed ? 'circa 1 cliente ogni ' + Math.round(contacted / signed) + ' contatti' : 'ancora nessun contratto nel periodo')
    ]));
    body.appendChild(el('p', { class: signed && contacted ? null : 'adm-hint', text: signed && contacted
      ? 'Per 4 clienti al mese ti servono circa ' + Math.ceil(4 * contacted / signed) + ' contatti e ' + Math.ceil(4 * met.length / signed) + ' appuntamenti al mese.'
      : 'Dopo ogni appuntamento scegli l\u2019esito («Firmato», «Ci pensa», «Non interessato»): qui vedrai quanti contatti servono per trovare un cliente.' }));
    if (open) body.appendChild(el('p', { class: 'adm-hint', text: open + (open === 1 ? ' appuntamento passato senza esito.' : ' appuntamenti passati senza esito.') }));
  }
  $('#convPeriod').addEventListener('change', renderConv);

  // «Con chi»: le attività trovate, così si collegano e si riempiono indirizzo e telefono
  function whoLabel(p) { return p.name + (town(p) ? ' — ' + town(p) : ''); }
  function fillWhoList() {
    var dl = $('#apWhoList'); dl.textContent = '';
    state.rows.filter(function (p) { return p.status !== 'non_interessato'; }).slice(0, 800)
      .forEach(function (p) { dl.appendChild(el('option', { value: whoLabel(p) })); });
  }
  function matchWho() {
    var v = $('#apWho').value.trim();
    return state.rows.filter(function (p) { return whoLabel(p) === v; })[0] || null;
  }
  $('#apWho').addEventListener('change', function () {
    var p = matchWho();
    if (!p) return;
    if (!$('#apPlace').value) $('#apPlace').value = p.address || '';
    if (!$('#apPhone').value) $('#apPhone').value = p.phone || '';
  });

  function apResetForm() {
    ap.editing = null;
    $('#apForm').reset();
    $('#apDate').value = ap.day;
    $('#apFormTitle').textContent = 'Nuovo appuntamento';
    $('#apSave').textContent = 'Fissa appuntamento';
    $('#apCancel').hidden = true;
  }
  function apEdit(a) {
    ap.editing = a;
    var p = prospectOf(a);
    $('#apDate').value = a.day;
    $('#apTime').value = dfHourAp.format(new Date(a.starts_at));
    $('#apDur').value = String(a.duration_min);
    $('#apWho').value = p ? whoLabel(p) : a.title;
    $('#apPlace').value = a.place || '';
    $('#apPhone').value = a.phone || '';
    $('#apNotes').value = a.notes || '';
    $('#apFormTitle').textContent = 'Modifica appuntamento';
    $('#apSave').textContent = 'Salva modifiche';
    $('#apCancel').hidden = false;
    $('#apTime').focus();
  }
  $('#apCancel').addEventListener('click', apResetForm);

  $('#apForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var day = $('#apDate').value, time = $('#apTime').value, who = $('#apWho').value.trim();
    if (!day || !time || !who) { toast('Servono giorno, ora e con chi', true); return; }
    var p = matchWho();
    var row = {
      starts_at: romeInstant(day, time), duration_min: +$('#apDur').value,
      title: p ? p.name : who, prospect_id: p ? p.id : (ap.editing && ap.editing.title === who ? ap.editing.prospect_id : null),
      place: $('#apPlace').value.trim() || null, phone: $('#apPhone').value.trim() || null, notes: $('#apNotes').value.trim()
    };
    // stesso giorno e ora già occupati: avviso, ma si può fissare lo stesso
    var clash = ap.list.filter(function (a) {
      if (ap.editing && a.id === ap.editing.id) return false;
      var s = new Date(a.starts_at).getTime(), e = s + a.duration_min * 60000, ns = new Date(row.starts_at).getTime(), ne = ns + row.duration_min * 60000;
      return !a.done && ns < e && s < ne;
    })[0];
    if (clash && !confirm('A quell\u2019ora hai già «' + clash.title + '» (' + dfHourAp.format(new Date(clash.starts_at)) + '). Fissare lo stesso?')) return;
    $('#apSave').disabled = true;
    var r = ap.editing
      ? await sb.from('appointments').update(row).eq('id', ap.editing.id).select().single()
      : await sb.from('appointments').insert(row).select().single();
    $('#apSave').disabled = false;
    if (r.error) { toast('Non salvato: ' + r.error.message, true); return; }
    toast(ap.editing ? 'Appuntamento aggiornato' : 'Appuntamento fissato il ' + fmtDate(day) + ' alle ' + time);
    ap.day = day; ap.month = day.slice(0, 7);
    apResetForm();
    await loadAppts();
  });

  async function apUpdate(a, patch, msg) {
    var r = await sb.from('appointments').update(patch).eq('id', a.id).select().single();
    if (r.error) { toast('Non salvato: ' + r.error.message, true); return; }
    Object.assign(a, r.data); a.day = dayKeyAp.format(new Date(a.starts_at));
    toast(msg); renderAppts();
  }
  async function apDelete(a) {
    if (!confirm('Eliminare l\u2019appuntamento con ' + a.title + ' del ' + fmtDate(a.day) + ' alle ' + dfHourAp.format(new Date(a.starts_at)) + '?')) return;
    var r = await sb.from('appointments').delete().eq('id', a.id);
    if (r.error) { toast('Non eliminato: ' + r.error.message, true); return; }
    if (ap.editing && ap.editing.id === a.id) apResetForm();
    toast('Appuntamento eliminato');
    await loadAppts();
  }
  // dalla scheda di un'attività: «Fissa appuntamento» riempie il modulo e porta al calendario
  function apFrom(p) {
    apResetForm();
    $('#apWho').value = whoLabel(p);
    $('#apPlace').value = p.address || '';
    $('#apPhone').value = p.phone || '';
    $('#apptBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(function () { $('#apTime').focus(); }, 400);
  }

  function apMove(n) {
    var d = apDate(ap.month + '-01'); d.setUTCMonth(d.getUTCMonth() + n);
    ap.month = d.toISOString().slice(0, 7);
    renderApCal();
  }
  $('#apPrev').addEventListener('click', function () { apMove(-1); });
  $('#apNext').addEventListener('click', function () { apMove(1); });
  $('#apToday').addEventListener('click', function () { apPick(todayIso()); });
  NoiflaCal.picker({
    anchor: $('#apMonth'),
    get: function () { return ap.month; },
    pick: function (ym) { apPick(ym === todayIso().slice(0, 7) ? todayIso() : ym + '-01'); }
  });

  boot();
})();
