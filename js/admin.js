/* Noifla Digital Studio — gestionale (JavaScript vanilla + Bootstrap + supabase-js).
   I permessi stanno nel database (RLS): questa pagina mostra solo ciò che l'utente può leggere.
   Tutto il testo inserito da clienti e admin viene scritto con textContent, mai come HTML. */
(function () {
  'use strict';

  var cfg = window.NOIFLA_SUPABASE || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var LABEL = {
    plan: { piano_completo: 'Completo', piano_base: 'Base' },
    sub: { attivo: 'Attivo', in_rinnovo: 'In rinnovo', scaduto: 'Scaduto' },
    pay: { pagato: 'Pagato', fallito: 'Fallito', in_attesa: 'In attesa' },
    cat: { modifica_inclusa: 'Modifica inclusa', extra_preventivo: 'Extra / preventivo', bug_assistenza: 'Bug / assistenza' },
    status: { aperto: 'Aperto', in_lavorazione: 'In lavorazione', completato: 'Completato', rifiutato_extra: 'Rifiutato / extra' },
    note: { intervista: 'Intervista iniziale', accordo: 'Accordo', specifica: 'Specifica', altro: 'Altro' },
    pkg: { in_attesa: 'Fattura inviata, da pagare', pagato: 'Pagato', attivo: 'Attivo', concluso: 'Concluso', annullato: 'Annullato' },
    reward: { mese_amico: 'Mese gratis di benvenuto', mese_presentatore: 'Mese gratis per un amico presentato', targhetta: 'Targhetta recensioni (vecchia promo)' },
    method: { bonifico: 'Bonifico', contanti: 'Contanti', omaggio: 'Mese gratis', stripe: 'Stripe' },
    stage: { in_regola: 'In regola', in_ritardo: 'Bonifico in arrivo', promemoria: 'Promemoria', secondo_avviso: 'Secondo avviso', da_sospendere: 'Da sospendere', da_chiudere: 'Da chiudere' }
  };
  // stato del premio: i mesi gratis diventano un canone coperto in più
  function rewardStatus(r) {
    if (r.status === 'annullato') return ['Annullato', 'muted'];
    if (r.kind === 'targhetta') return r.status === 'applicato' ? ['Consegnata', 'ok'] : ['Da consegnare', 'warn'];
    return r.status === 'applicato' ? ['Applicato', 'ok'] : ['In attesa del pagamento', 'warn'];
  }
  function isStripe(c) { return c && c.payment_method !== 'bonifico' && c.payment_method !== 'regalo'; }
  // i clienti arrivati dalla ricerca clienti hanno il metodo vuoto finché non lo scegli
  function noMethod(c) { return !!c && !c.payment_method; }
  // sito regalato (amici): niente canone, pagamenti e avvisi
  function isGift(c) { return !!c && c.payment_method === 'regalo'; }
  var KIND_NAME = { periodico: 'Bonifico periodico', ordinario: 'Bonifico ordinario', istantaneo: 'Bonifico istantaneo', contanti: 'Contanti' };
  // contanti: solo per il pacchetto annuale (nel database è un pagamento a mano come il bonifico)
  function isCash(c) { return !!c && c.payment_method === 'bonifico' && c.transfer_kind === 'contanti'; }
  function methodName(c) {
    return noMethod(c) ? 'Metodo da scegliere' : isGift(c) ? 'Regalo' : isStripe(c) ? 'Stripe' : KIND_NAME[c.transfer_kind] || 'Bonifico';
  }
  // valore del menu «Metodo di pagamento»: stripe, bonifico:periodico|ordinario|istantaneo, regalo o vuoto
  function methodValue(c) {
    if (!c || !c.payment_method) return '';
    return c.payment_method === 'bonifico' ? 'bonifico:' + (c.transfer_kind || 'periodico') : c.payment_method;
  }
  // cosa fare quando un bonifico è in ritardo (i giorni sono nelle impostazioni del database)
  var STAGE_TODO = {
    promemoria: 'Mandagli un promemoria gentile.',
    secondo_avviso: 'Secondo avviso: scrivigli la data in cui il sito verrà sospeso.',
    da_sospendere: 'Sospendi il sito: metti la pagina «sito momentaneamente non disponibile».',
    da_chiudere: 'Chiudi il contratto e segna il cliente come scaduto.'
  };
  // con Stripe il primo passo è diverso: Stripe riprova da solo, il cliente può pagare la fattura con un altro metodo
  function stageTodo(c) {
    if (isStripe(c) && c.bank_stage === 'promemoria') return 'Stripe riprova da solo: mandagli il link per pagare la fattura con un\'altra carta o con il conto.';
    return STAGE_TODO[c.bank_stage] || '';
  }
  var LATE = ['promemoria', 'secondo_avviso', 'da_sospendere', 'da_chiudere'];
  var TONE = {
    sub: { attivo: 'ok', in_rinnovo: 'bad', scaduto: 'muted' },
    pay: { pagato: 'ok', fallito: 'bad', in_attesa: 'warn' },
    status: { aperto: 'info', in_lavorazione: 'warn', completato: 'ok', rifiutato_extra: 'muted' },
    pkg: { in_attesa: 'warn', pagato: 'info', attivo: 'ok', concluso: 'muted', annullato: 'muted' },
    stage: { in_regola: 'ok', in_ritardo: 'muted', promemoria: 'warn', secondo_avviso: 'warn', da_sospendere: 'bad', da_chiudere: 'bad' },
    method: { bonifico: 'ok', contanti: 'ok', omaggio: 'info', stripe: 'muted' }
  };

  /* ---------- utilità ---------- */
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
  var dfDate = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' });
  var dfTime = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  // le date senza ora (es. "2026-12-09") vanno lette come giorno, non come mezzanotte UTC
  function fmtDate(v) { return v ? dfDate.format(new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T12:00:00Z' : v)) : '–'; }
  function todayIso() {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return p;   // AAAA-MM-GG
  }
  // link WhatsApp con il messaggio già scritto (numeri italiani senza prefisso: aggiunge il 39)
  function waLink(phone, text) {
    var d = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
    if (!d) return null;
    if (d.length <= 10 && d.charAt(0) === '3') d = '39' + d;
    return 'https://wa.me/' + d + '?text=' + encodeURIComponent(text);
  }
  function stageBadge(c) {
    if (!c.bank_stage) return null;
    var t = isStripe(c) && c.bank_stage === 'in_ritardo' ? 'Pagamento non riuscito' : LABEL.stage[c.bank_stage];
    if (c.days_overdue > 0) t += ' · ' + c.days_overdue + (c.days_overdue === 1 ? ' giorno' : ' giorni');
    return badge(t, TONE.stage[c.bank_stage]);
  }
  function fmtTime(v) { return v ? dfTime.format(new Date(v)) : '–'; }
  function euro(v) { return v == null ? '–' : Number(v).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }); }
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg; t.hidden = false; t.classList.toggle('is-bad', !!bad);
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 3500);
  }
  function errText(e) { return (e && (e.message || e.error_description)) || 'Errore imprevisto'; }
  function show(id) { ['#viewConfig', '#viewLogin', '#viewApp'].forEach(function (v) { $(v).hidden = v !== id; }); }

  /* ---------- avvio ---------- */
  var configured = cfg.supabaseUrl && cfg.supabaseAnonKey && !/TUO-PROGETTO|INCOLLA/.test(cfg.supabaseUrl + cfg.supabaseAnonKey);
  if (!configured || !window.supabase) { show('#viewConfig'); return; }
  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });

  var state = { clients: [], tickets: [], current: null, view: 'clients' };
  var drawer = null;

  async function boot() {
    var res = await sb.auth.getSession();
    var session = res.data && res.data.session;
    if (!session) { show('#viewLogin'); $('#lEmail').focus(); return; }
    var adm = await sb.rpc('is_admin');
    if (adm.error || adm.data !== true) {
      await sb.auth.signOut();
      show('#viewLogin');
      loginError('Questo account non è autorizzato al gestionale.');
      return;
    }
    $('#userEmail').textContent = session.user.email || '';
    // le tue visite al sito da questo browser non contano nella sezione «Visite»
    try { localStorage.setItem('noifla_no_track', '1'); } catch (e) { /* storage non disponibile */ }
    show('#viewApp');
    await refreshAll();
    await openFromLink();
  }

  /* ---------- arrivo dalla ricerca clienti: ?da_ricerca=<attività> o ?cliente=<cliente> ---------- */
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  async function openFromLink() {
    var q = new URLSearchParams(location.search);
    var cid = q.get('cliente'), pid = q.get('da_ricerca'), fresh = q.get('nuovo');
    if (fresh && !cid && !pid) {   // appuntamento «firmato» senza un'attività della ricerca collegata
      history.replaceState(null, '', 'admin.html');
      await openClient(null);
      var nf = $('#clientForm');
      nf.elements.business_name.value = fresh.slice(0, 200);
      nf.elements.phone.value = (q.get('tel') || '').slice(0, 40);
      nf.elements.payment_method.value = '';
      showMethodFields();
      toast('Scheda compilata dall\u2019appuntamento: completa e salva');
      return;
    }
    if (!cid && !pid) return;
    history.replaceState(null, '', 'admin.html');   // ricaricando la pagina non si riapre
    if (cid && UUID.test(cid)) { if (clientById(cid)) openClient(cid); else toast('Cliente non trovato', true); return; }
    if (!pid || !UUID.test(pid)) return;
    var r = await sb.from('prospects').select('*').eq('id', pid).maybeSingle();
    if (r.error || !r.data) { toast('Attività della ricerca non trovata', true); return; }
    var p = r.data;
    if (p.client_id && clientById(p.client_id)) { openClient(p.client_id); return; }
    await openClient(null);
    state.fromProspect = p;
    var f = $('#clientForm');
    f.elements.business_name.value = p.name || '';
    f.elements.phone.value = p.phone || '';
    if (p.kind === 'sito_vecchio' && p.website) f.elements.site_url.value = p.website;
    f.elements.address.value = p.address || '';
    f.elements.payment_method.value = '';   // il metodo di pagamento lo scegli tu
    showMethodFields();
    toast('Scheda compilata da «' + p.name + '»: completa e salva');
  }
  // dopo il salvataggio: l'attività diventa «Cliente» nella ricerca e i suoi dati finiscono in una nota
  async function linkProspect(p, clientId) {
    var l = await sb.rpc('prospect_link_client', { p_id: p.id, p_client_id: clientId });
    if (l.error) { toast('Cliente creato, ma la ricerca non è stata aggiornata: ' + errText(l.error), true); return; }
    var body = ['Dalla ricerca clienti (' + ({ nessun_sito: 'senza sito', sito_vecchio: 'sito vecchio' }[p.kind] || p.kind) + ')',
      p.category, p.address, p.website ? 'Sito o pagina: ' + p.website : null, p.maps_url ? 'Google Maps: ' + p.maps_url : null,
      p.notes ? 'Note della ricerca:\n' + p.notes : null].filter(Boolean).join('\n');
    await sb.from('client_notes').insert({ client_id: clientId, kind: 'altro', body: body.slice(0, 5000) });
  }

  /* ---------- login / logout ---------- */
  function loginError(msg) { var e = $('#loginError'); e.textContent = msg || ''; e.hidden = !msg; }
  $('#loginForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    loginError('');
    var btn = $('#loginBtn'); btn.disabled = true;
    var r = await sb.auth.signInWithPassword({ email: $('#lEmail').value.trim(), password: $('#lPass').value });
    btn.disabled = false;
    if (r.error) { loginError('Email o password non corretti.'); return; }
    $('#lPass').value = '';
    boot();
  });
  $('#logoutBtn').addEventListener('click', async function () { await sb.auth.signOut(); location.reload(); });

  /* ---------- dati ---------- */
  async function loadClients() {
    var res = await Promise.all([
      sb.from('client_overview').select('*').order('business_name', { ascending: true }),
      sb.from('clients').select('id, transfer_kind, address, lat, lng')   // tipo di bonifico e indirizzo: non sono nella vista
    ]);
    var r = res[0];
    if (r.error) throw r.error;
    var kinds = {};
    (res[1].data || []).forEach(function (x) { kinds[x.id] = x; });
    state.clients = (r.data || []).map(function (c) {
      var k = kinds[c.id] || {};
      c.transfer_kind = k.transfer_kind || null; c.address = k.address || null; c.lat = k.lat == null ? null : k.lat; c.lng = k.lng == null ? null : k.lng;
      return c;
    });
  }
  // Supabase dà al massimo 1000 righe per richiesta: si leggono a blocchi finché arrivano
  async function fetchAll(make) {
    var all = [], step = 1000;
    for (var from = 0; ; from += step) {
      var r = await make().range(from, from + step - 1);
      if (r.error) throw r.error;
      all = all.concat(r.data || []);
      if (!r.data || r.data.length < step) return all;
    }
  }
  async function loadTickets() {
    state.tickets = await fetchAll(function () { return sb.from('tickets').select('*').order('created_at', { ascending: false }).order('id', { ascending: false }); });
    // quante foto ha ogni ticket (per il segno nella tabella)
    var photos = await fetchAll(function () { return sb.from('ticket_photos').select('ticket_id').order('id'); });
    state.photoCount = {};
    photos.forEach(function (x) { state.photoCount[x.ticket_id] = (state.photoCount[x.ticket_id] || 0) + 1; });
  }
  // bonifici in ritardo: chi è oltre la scadenza, con cosa fare
  function renderLate() {
    var box = $('#lateBox');
    var list = state.clients.filter(function (c) { return LATE.indexOf(c.bank_stage) >= 0; })
      .sort(function (a, b) { return b.days_overdue - a.days_overdue; });
    box.textContent = '';
    box.hidden = !list.length;
    if (!list.length) return;
    box.appendChild(el('p', null, [el('strong', { text: list.length === 1 ? '1 pagamento in ritardo' : list.length + ' pagamenti in ritardo' }),
      document.createTextNode(': per i bonifici prima di scrivere controlla il conto, potrebbe essere già arrivato.')]));
    var ul = el('ul', { class: 'adm-late' });
    list.forEach(function (c) {
      var name = el('button', { class: 'adm-link', type: 'button', text: c.business_name });
      name.addEventListener('click', function () { openClient(c.id, 'payments'); });
      ul.appendChild(el('li', null, [name, ' ', badge(methodName(c), 'muted'), ' ', stageBadge(c), ' ', el('span', { text: stageTodo(c) })]));
    });
    box.appendChild(ul);
  }
  // premi «Porta un amico» ancora da applicare (la targhetta della vecchia promo non c'è più)
  async function loadPendingRewards() {
    var r = await sb.from('referral_rewards').select('id, kind, beneficiary_id').eq('status', 'da_applicare').neq('kind', 'targhetta');
    state.pendingRewards = r.error ? [] : (r.data || []);   // senza la migrazione della promo la dashboard funziona lo stesso
  }
  function renderPendingRewards() {
    var box = $('#referralBox'), list = state.pendingRewards || [];
    box.textContent = '';
    box.hidden = !list.length;
    if (!list.length) return;
    box.appendChild(document.createTextNode('Porta un amico: ' + list.length + (list.length === 1 ? ' mese gratis in attesa' : ' mesi gratis in attesa') + '. '));
    var names = list.map(function (r) { var c = clientById(r.beneficiary_id); return c ? c.business_name : null; })
      .filter(function (v, i, a) { return v && a.indexOf(v) === i; });
    if (names.length) box.appendChild(document.createTextNode('Clienti: ' + names.join(', ') + '. '));
    box.appendChild(document.createTextNode('Si applicano da soli: con Stripe al prossimo pagamento, con il bonifico appena il cliente ha pagato il primo canone.'));
  }
  // pagamenti Stripe arrivati per un customer che non è in nessuna scheda (abbonamento creato a mano su Stripe)
  async function loadUnlinked() {
    var r = await sb.from('payments').select('stripe_customer_id, amount_cents, created_at').is('client_id', null)
      .not('stripe_customer_id', 'is', null).order('created_at', { ascending: false }).limit(50);
    state.unlinked = r.error ? [] : (r.data || []);
  }
  function renderUnlinked() {
    var box = $('#unlinkedBox'), list = state.unlinked || [];
    box.textContent = '';
    box.hidden = !list.length;
    if (!list.length) return;
    var ids = list.map(function (p) { return p.stripe_customer_id; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    box.appendChild(el('p', null, [el('strong', { text: list.length === 1 ? '1 pagamento Stripe non collegato' : list.length + ' pagamenti Stripe non collegati' }),
      document.createTextNode(': arrivano da un cliente Stripe che non è in nessuna scheda. Incolla il customer ID nella scheda giusta (Dati) e salva: si collegano da soli. Customer: ' + ids.join(', '))]));
  }
  async function refreshAll() {
    lastRefresh = Date.now();   // vedi autoRefresh in fondo
    // conti di oggi: mesi dei pacchetti, mesi gratis, ritardi (se la migrazione dei bonifici non c'è, si va avanti lo stesso)
    try { await sb.rpc('admin_bank_tick'); } catch (e) { /* niente */ }
    try { await Promise.all([loadClients(), loadTickets(), loadPendingRewards(), loadUnlinked(), loadRevenue(), loadExtras()]); }
    catch (e) { toast('Impossibile caricare i dati: ' + errText(e), true); return; }
    renderStats(); renderLate(); renderPendingRewards(); renderUnlinked(); renderDeadlines(); renderApptToday(); renderCare(); renderClients(); renderTicketFilters(); renderTickets(); renderWorkSummary();
    if (state.view === 'revenue') renderRevenue();
    if (state.current) {
      var fresh = clientById(state.current.id);
      if (fresh) { state.current = fresh; renderDrawerHead(); renderClientDeadlines(); }
    }
  }
  function clientById(id) { return state.clients.filter(function (c) { return c.id === id; })[0]; }

  /* ---------- riepilogo ---------- */
  // in ritardo: canone non pagato da un cliente ancora attivo (chi ha disdetto sta tra le disdette)
  function isLate(c) {
    return c.subscription_status !== 'scaduto' && (LATE.indexOf(c.bank_stage) >= 0 || c.last_payment_status === 'fallito');
  }
  function needsAttention(c) {
    if (c.subscription_status === 'scaduto') return false;
    return c.subscription_status === 'in_rinnovo' || c.last_payment_status === 'fallito' || c.stripe_failed_open || LATE.indexOf(c.bank_stage) >= 0 ||
      c.loyalty_state === 'in_arrivo' || c.loyalty_state === 'da_applicare' || c.restyling_state === 'disponibile' ||
      (c.changes_quota > 0 && c.changes_used_this_month >= c.changes_quota);
  }
  function renderStats() {
    var cs = state.clients;
    $('#stActive').textContent = cs.filter(function (c) { return c.subscription_status === 'attivo'; }).length;
    $('#stFailed').textContent = cs.filter(isLate).length;
    $('#stLoyalty').textContent = cs.filter(function (c) { return c.loyalty_state === 'in_arrivo' || c.loyalty_state === 'da_applicare'; }).length;
    $('#stTickets').textContent = state.tickets.filter(function (t) { return t.status === 'aperto' || t.status === 'in_lavorazione'; }).length;
    $('#stCancelled').textContent = cs.filter(function (c) { return c.subscription_status === 'scaduto'; }).length;
    markStats();
  }
  // riquadro acceso: quello che corrisponde alla scheda e al filtro in uso
  function markStats() {
    $$('.adm-stat--btn').forEach(function (b) {
      var v = b.dataset.view;
      var on = state.view === v && (v === 'clients' ? $('#clientFilter').value === b.dataset.filter
        : $('#ticketStatusFilter').value === b.dataset.filter && !$('#ticketClientFilter').value);
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  $$('.adm-stat--btn').forEach(function (b) {
    b.addEventListener('click', function () {
      var v = b.dataset.view, on = b.classList.contains('is-active');
      showView(v);
      if (v === 'clients') {
        $('#clientFilter').value = on ? 'all' : b.dataset.filter;
        if (!on) $('#clientSearch').value = '';
        renderClients();
      } else {
        $('#ticketStatusFilter').value = on ? 'all' : 'open';
        $('#ticketClientFilter').value = '';
        renderTickets();
      }
      markStats();
      $(v === 'clients' ? '#paneClients' : '#paneTickets').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  /* ---------- badge ricorrenti ---------- */
  function loyaltyBadge(c) {
    if (c.loyalty_state === 'da_applicare') return badge('36 mesi raggiunti: riduci a ' + euro(c.loyalty_rate), 'warn-strong');
    if (c.loyalty_state === 'in_arrivo') return badge((c.months_to_loyalty === 1 ? 'Manca 1 rata' : 'Mancano ' + c.months_to_loyalty + ' rate') + ' ai 36 mesi', 'warn');
    if (c.loyalty_state === 'applicata') return badge('Tariffa fedeltà applicata', 'ok');
    return null;
  }
  // da quando si contano le modifiche: dall'inizio del canone in corso, o dal mese solare per chi non paga ancora
  function quotaPeriod(c) {
    if (c.changes_period_kind === 'canone') return 'dal ' + fmtDate(c.changes_period_start);
    return c.changes_period_kind === 'pagamento' ? 'dal pagamento del ' + fmtDate(c.changes_period_start) : 'questo mese';
  }
  function quotaBadge(c) {
    if (c.plan !== 'piano_completo') return badge('A pagamento (20€/ora)', 'muted');
    var used = c.changes_used_this_month, q = c.changes_quota;
    var tone = used >= q ? 'bad' : used === q - 1 ? 'warn' : 'ok';
    return badge(used + '/' + q + ' modifiche' + (used >= q ? ': esaurite' : ''), tone);
  }

  /* ---------- tabella clienti ---------- */
  // ordine della tabella: a parità si va sempre in ordine alfabetico
  function byName(a, b) { return String(a.business_name).localeCompare(String(b.business_name), 'it', { sensitivity: 'base', numeric: true }); }
  function sortClients(rows, how) {
    rows.sort(function (a, b) {
      var d = 0;
      if (how === 'cover') {
        // prima chi scade prima; chi non ha una data di copertura va in fondo
        if (!a.paid_until !== !b.paid_until) return a.paid_until ? -1 : 1;
        if (a.paid_until && a.paid_until !== b.paid_until) d = a.paid_until < b.paid_until ? -1 : 1;
      } else if (how === 'months') {
        d = (b.paid_months_count || 0) - (a.paid_months_count || 0);
      } else if (how === 'plan') {
        d = (a.plan === 'piano_completo' ? 0 : 1) - (b.plan === 'piano_completo' ? 0 : 1);
      }
      return d || byName(a, b);
    });
    return rows;
  }
  function renderClients() {
    var q = $('#clientSearch').value.trim().toLowerCase();
    var f = $('#clientFilter').value;
    var rows = state.clients.filter(function (c) {
      if (f === 'attention' && !needsAttention(c)) return false;
      // stessi criteri dei riquadri in alto
      if (f === 'late' && !isLate(c)) return false;
      if (f === 'loyalty' && !(c.loyalty_state === 'in_arrivo' || c.loyalty_state === 'da_applicare')) return false;
      if (['attivo', 'in_rinnovo', 'scaduto'].indexOf(f) >= 0 && c.subscription_status !== f) return false;
      if (f === 'm_stripe' && c.payment_method !== 'stripe') return false;
      if (f === 'm_bonifico' && c.payment_method !== 'bonifico') return false;
      if (f === 'm_none' && !noMethod(c)) return false;
      if (f === 'm_regalo' && !isGift(c)) return false;
      if (!q) return true;
      return [c.business_name, c.contact_name, c.email, c.phone, c.site_url].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    sortClients(rows, $('#clientSort').value);
    state.lastClientRows = rows;
    var body = $('#clientRows');
    body.textContent = '';
    rows.forEach(function (c) {
      var name = el('button', { class: 'adm-link', type: 'button', text: c.business_name });
      name.addEventListener('click', function () { openClient(c.id); });
      var sub = c.contact_name ? el('span', { class: 'adm-sub-line', text: c.contact_name }) : null;
      var months = el('td', { 'data-label': 'Mensilità' }, [el('span', { class: 'adm-num', text: String(c.paid_months_count) }), ' ', loyaltyBadge(c)]);
      body.appendChild(el('tr', { class: needsAttention(c) ? 'is-attention' : null }, [
        el('td', { 'data-label': 'Attività' }, [name, sub]),
        el('td', { 'data-label': 'Piano' }, [LABEL.plan[c.plan] + ' · ' + euro(c.monthly_rate), el('span', { class: 'adm-sub-line', text: methodName(c) })]),
        el('td', { 'data-label': 'Abbonamento' }, [badge(LABEL.sub[c.subscription_status], TONE.sub[c.subscription_status])]),
        el('td', { 'data-label': 'Coperto fino al' }, c.paid_until
          ? [el('span', { text: fmtDate(c.paid_until) }), el('span', { class: 'adm-sub-line' }, [stageBadge(c)])]
          : [el('span', { class: 'adm-muted', text: checkoutOpen(c) ? 'link di pagamento inviato' : noMethod(c) ? 'metodo da scegliere' : isGift(c) ? 'sito in regalo' : isStripe(c) || isCash(c) ? 'nessun pagamento' : 'nessun bonifico' })]),
        months,
        el('td', { 'data-label': 'Modifiche' }, [quotaBadge(c)]),
        el('td', { 'data-label': 'Ticket aperti' }, [c.open_tickets ? badge(String(c.open_tickets), 'info') : el('span', { class: 'adm-muted', text: '0' })])
      ]));
    });
    $('#clientEmpty').hidden = rows.length > 0;
  }
  $('#clientSearch').addEventListener('input', renderClients);
  $('#clientFilter').addEventListener('change', function () { renderClients(); markStats(); });
  $('#clientSort').addEventListener('change', renderClients);

  /* ---------- tabella ticket ---------- */
  function renderTicketFilters() {
    var sel = $('#ticketClientFilter'), keep = sel.value;
    sel.textContent = '';
    sel.appendChild(el('option', { value: '', text: 'Tutti i clienti' }));
    state.clients.forEach(function (c) { sel.appendChild(el('option', { value: c.id, text: c.business_name })); });
    sel.value = keep;
  }
  // menu a tendina che salva subito un campo del ticket (stato o categoria)
  function ticketSelect(t, field) {
    var labels = field === 'status' ? LABEL.status : LABEL.cat;
    var s = el('select', { class: 'adm-input adm-input--auto adm-input--sm', 'aria-label': field === 'status' ? 'Stato del ticket' : 'Categoria del ticket' });
    Object.keys(labels).forEach(function (k) { s.appendChild(el('option', { value: k, text: labels[k] })); });
    s.value = t[field];
    if (field === 'status') s.dataset.tone = TONE.status[t.status];
    else if (t.category === 'modifica_inclusa') s.dataset.tone = 'info';
    s.addEventListener('change', async function () {
      s.disabled = true;
      var patch = {}; patch[field] = s.value;
      var r = await sb.from('tickets').update(patch).eq('id', t.id);
      s.disabled = false;
      if (r.error) { toast(errText(r.error), true); s.value = t[field]; return; }
      toast(field === 'status' ? 'Stato aggiornato' : 'Categoria aggiornata');
      await refreshAll();
      if (state.current) loadClientTickets();
    });
    return s;
  }
  function statusSelect(t) { return ticketSelect(t, 'status'); }
  function renderTickets() {
    var fs = $('#ticketStatusFilter').value, fc = $('#ticketClientFilter').value;
    var rows = state.tickets.filter(function (t) {
      if (fc && t.client_id !== fc) return false;
      if (fs === 'open') return t.status === 'aperto' || t.status === 'in_lavorazione';
      return fs === 'all' || t.status === fs;
    });
    var body = $('#ticketRows');
    body.textContent = '';
    rows.forEach(function (t) {
      var c = clientById(t.client_id);
      var cl = el('button', { class: 'adm-link', type: 'button', text: c ? c.business_name : '–' });
      if (c) cl.addEventListener('click', function () { openClient(c.id, 'tickets'); });
      body.appendChild(el('tr', null, [
        el('td', { 'data-label': 'Data', text: fmtTime(t.created_at) }),
        el('td', { 'data-label': 'Cliente' }, [cl]),
        el('td', { 'data-label': 'Richiesta', class: 'adm-td--wide' }, [el('strong', { text: t.title }), t.description ? el('span', { class: 'adm-sub-line adm-pre', text: t.description }) : null,
          t.source === 'cliente' ? badge('dal cliente', 'info') : null,
          state.photoCount && state.photoCount[t.id] ? ' ' : null,
          state.photoCount && state.photoCount[t.id] ? badge(state.photoCount[t.id] + ' foto', 'muted') : null]),
        el('td', { 'data-label': 'Categoria' }, [ticketSelect(t, 'category')]),
        el('td', { 'data-label': 'Stato' }, [statusSelect(t)]),
        el('td', { 'data-label': 'Chiuso il', text: fmtTime(t.closed_at) })
      ]));
    });
    $('#ticketEmpty').hidden = rows.length > 0;
  }
  $('#ticketStatusFilter').addEventListener('change', function () { renderTickets(); markStats(); });
  $('#ticketClientFilter').addEventListener('change', function () { renderTickets(); markStats(); });

  /* ---------- fatturato: incassi per periodo e metodo, calendario ---------- */
  // pagamenti ricevuti, contati nel giorno (ora italiana) in cui sono arrivati
  var REV_METHODS = [
    { key: 'stripe', label: 'Carta / SEPA (Stripe)', cls: 'stripe' },
    { key: 'bonifico', label: 'Bonifico', cls: 'bonifico' },
    { key: 'contanti', label: 'Contanti', cls: 'contanti' },
    { key: 'omaggio', label: 'Omaggio', cls: 'omaggio' }
  ];
  var dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });
  var dfHour = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  var dfLong = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  var dfMonth = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  state.rev = { list: [], failed: [], month: null, day: null };

  async function loadRevenue() {
    // Supabase dà al massimo 1000 righe per richiesta: si leggono a blocchi finché arrivano
    var all = [], step = 1000;
    for (var from = 0; ; from += step) {
      var r = await sb.from('payments')
        .select('id, client_id, amount_cents, method, paid_at, months, annual_package_id, billing_reason, note')
        .eq('status', 'pagato').not('paid_at', 'is', null)
        .order('paid_at', { ascending: true }).order('id', { ascending: true })
        .range(from, from + step - 1);
      if (r.error) throw r.error;
      all = all.concat(r.data || []);
      if (!r.data || r.data.length < step) break;
    }
    state.rev.list = all.map(function (p) { p.day = dayKey.format(new Date(p.paid_at)); return p; });
    // pagamenti Stripe non riusciti e mai recuperati (servono per la tabella dei clienti paganti)
    var f = await sb.from('payments').select('client_id, created_at').eq('status', 'fallito').order('created_at').limit(1000);
    state.rev.failed = (f.data || []).map(function (p) { return { client_id: p.client_id, day: dayKey.format(new Date(p.created_at)) }; });
  }
  // date AAAA-MM-GG come giorni di calendario (UTC a mezzogiorno: niente sorprese con l'ora legale)
  function isoDay(d) { return d.toISOString().slice(0, 10); }
  function dayDate(k) { return new Date(k + 'T12:00:00Z'); }
  function addDays(k, n) { var d = dayDate(k); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); }
  function sumBy(list) {
    var out = { total: 0, count: 0, by: {} };
    list.forEach(function (p) {
      // i canoni a 0 € coperti dal pacchetto si vedono nel giorno ma non contano come incassi
      if (!p.amount_cents && p.method !== 'omaggio') return;
      var m = out.by[p.method] || (out.by[p.method] = { cents: 0, count: 0 });
      m.cents += p.amount_cents; m.count++; out.total += p.amount_cents; out.count++;
    });
    return out;
  }
  // clienti diversi che hanno pagato qualcosa (i canoni a 0 € e gli omaggi non contano)
  function payersOf(list) {
    var seen = {};
    list.forEach(function (p) { if (p.amount_cents > 0 && p.method !== 'omaggio') seen[p.client_id || ('p' + p.id)] = true; });
    return Object.keys(seen).length;
  }
  function clientsLabel(n) { return n + (n === 1 ? ' cliente' : ' clienti'); }
  function payWhat(p) {
    if (isWorkPay(p)) return 'Lavoro a ore';
    if (p.method === 'omaggio') return p.note || 'Mese in omaggio';
    if (!p.amount_cents && p.annual_package_id) return 'Canone coperto dal pacchetto';
    // le fatture Stripe «manual» le crea solo il pacchetto annuale
    if (p.annual_package_id || (p.method === 'stripe' && p.billing_reason === 'manual')) return 'Pacchetto annuale';
    if (p.method === 'stripe') return 'Abbonamento Stripe';
    return p.months > 1 ? p.months + ' canoni' : p.months === 1 ? 'Canone mensile' : 'Pagamento';
  }

  function renderRevenue() {
    var today = todayIso();
    if (!state.rev.month) state.rev.month = today.slice(0, 7);
    if (!state.rev.day) state.rev.day = today;
    renderRevPeriods();
    renderRevCalendar();
    renderRevDay();
    renderRevClients();
    renderRevGoal();
  }

  /* ---------- obiettivo: quanti clienti servono per un netto al mese ---------- */
  var GOAL_KEY = 'noifla.revGoal';
  function goalInputs() {
    var g; try { g = JSON.parse(localStorage.getItem(GOAL_KEY) || 'null'); } catch (e) { g = null; }
    return g || {};
  }
  // clienti che pagano un canone: attivi o in rinnovo, non in regalo, con una tariffa
  function payingClients(untilDay) {
    return (state.clients || []).filter(function (c) {
      return c.subscription_status !== 'scaduto' && c.payment_method !== 'regalo' && Number(c.monthly_rate) > 0 &&
        (!untilDay || !c.contract_start_date || c.contract_start_date <= untilDay);
    });
  }
  async function renderRevGoal() {
    var st = await getSettings(), today = todayIso(), saved = goalInputs();
    var rc = Number(st.rate_completo) || 49, rb = Number(st.rate_base) || 29;
    var fNet = $('#goalNet'), fRes = $('#goalReserve'), fMonth = $('#goalMonth');
    if (!fNet.dataset.ready) {
      fNet.value = saved.net || 1300; fRes.value = saved.reserve != null ? saved.reserve : 30;
      fMonth.value = saved.month || (+today.slice(0, 4) + 1) + '-10';
      [fNet, fRes, fMonth].forEach(function (f) { f.addEventListener('input', renderRevGoal); });
      fNet.dataset.ready = '1';
    }
    var net = Math.max(0, Number(fNet.value) || 0), res = Math.min(90, Math.max(0, Number(fRes.value) || 0)) / 100;
    var ym = /^\d{4}-\d{2}$/.test(fMonth.value) ? fMonth.value : today.slice(0, 7);
    localStorage.setItem(GOAL_KEY, JSON.stringify({ net: net, reserve: Math.round(res * 100), month: ym }));

    var keep = 1 - res, gross = keep > 0 ? net / keep : 0;
    var monthName = function (k) { return dfMonth.format(dayDate(k + '-01')); };
    var addMonths = function (k, n) { var d = dayDate(k + '-01'); d.setUTCMonth(d.getUTCMonth() + n); return isoDay(d).slice(0, 7); };
    var monthEnd = function (k) { return addDays(addMonths(k, 1) + '-01', -1); };
    // nel gestionale: in un mese pagano i clienti partiti entro la fine di quel mese (attivi, non in regalo)
    var mrrOf = function (k) { return payingClients(monthEnd(k)).reduce(function (s, c) { return s + Number(c.monthly_rate); }, 0); };
    var at = payingClients(monthEnd(ym)), mrrAt = mrrOf(ym), netAt = mrrAt * keep;
    var pct = net > 0 ? Math.min(100, Math.round(netAt / net * 100)) : 0, ok = netAt >= net;
    // canone medio dei clienti nel gestionale (misti come vengono); senza clienti, metà Completo e metà Base
    var avg = at.length ? mrrAt / at.length : (rc + rb) / 2;
    var need = avg > 0 ? Math.ceil(gross / avg) : 0, missing = Math.max(0, avg > 0 ? Math.ceil((gross - mrrAt) / avg) : 0);
    // primo mese in cui il netto arriva all'obiettivo, fino all'ultimo cliente in partenza nel gestionale
    var last = (state.clients || []).reduce(function (m, c) { var k = (c.contract_start_date || '').slice(0, 7); return k > m ? k : m; }, ym);
    var reach = null;
    for (var k = today.slice(0, 7); k <= last; k = addMonths(k, 1)) { if (mrrOf(k) * keep >= net) { reach = k; break; } }
    var inc = sumBy(state.rev.list.filter(function (p) { return p.day.slice(0, 7) === ym; })).total / 100;

    var out = $('#goalOut'); out.textContent = '';
    out.appendChild(el('div', { class: 'adm-goal__big' }, [
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Canoni lordi al mese che ti servono' }), el('span', { class: 'adm-stat__n', text: euro(gross) }),
        el('span', { class: 'adm-hint', text: euro(net) + ' netti + ' + Math.round(res * 100) + '% messo via (' + euro(gross - net) + ')' })]),
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Clienti che ti servono' }), el('span', { class: 'adm-stat__n', text: String(need) }),
        el('span', { class: 'adm-hint', text: 'Con il canone medio dei tuoi clienti (' + euro(avg) + ') · solo Completo ' + Math.ceil(gross / rc) + ', solo Base ' + Math.ceil(gross / rb) })])
    ]));

    var fill = el('span', { class: 'adm-goal__fill' + (ok ? ' is-ok' : '') });
    fill.style.width = pct + '%';   // via CSSOM: la CSP non permette attributi style
    var bar = el('div', { class: 'adm-goal__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Obiettivo raggiunto al ' + pct + '%' }, [fill]);
    var verdict = ok ? 'Obiettivo raggiunto' + (reach ? ' da ' + monthName(reach) : '') + '.'
      : 'Mancano circa ' + missing + (missing === 1 ? ' cliente' : ' clienti') + ' (' + euro((gross - mrrAt) * keep) + ' netti al mese). ' +
        (reach ? 'Con i clienti nel gestionale ci arrivi a ' + monthName(reach) + '.' : 'Con i clienti nel gestionale non ci arrivi: a ' + monthName(last) + ' sei a ' + euro(mrrOf(last) * keep) + ' netti.');
    out.appendChild(el('div', { class: 'adm-goal__status' }, [
      el('p', null, [el('strong', { text: 'A ' + monthName(ym) + ': ' }), at.length + ' clienti paganti, canoni ' + euro(mrrAt) + ' al mese → ' + euro(netAt) + ' netti (' + pct + '% dell\'obiettivo).']),
      bar,
      el('p', { class: ok ? 'adm-goal__ok' : 'adm-goal__ko', text: verdict })
    ]));
    // netto mese per mese nell'anno scelto
    var y = ym.slice(0, 4), months = el('ol', { class: 'adm-goal__months', 'aria-label': 'Netto mese per mese nel ' + y });
    for (var mm = 1; mm <= 12; mm++) {
      var key = y + '-' + (mm < 10 ? '0' : '') + mm, nn = mrrOf(key) * keep;
      months.appendChild(el('li', { class: (key === ym ? 'is-sel' : '') + (nn >= net ? ' is-ok' : '') }, [
        el('span', { text: new Intl.DateTimeFormat('it-IT', { month: 'short', timeZone: 'UTC' }).format(dayDate(key + '-01')) }),
        el('strong', { text: euro(Math.round(nn)).replace(/,00\s?€$/, ' €') })
      ]));
    }
    out.appendChild(el('p', { class: 'adm-hint adm-goal__mhead', text: 'Netto al mese nel ' + y + ', con i clienti nel gestionale:' }));
    out.appendChild(months);
    var lines = el('ul', { class: 'adm-goal__list' });
    lines.appendChild(el('li', { text: 'Incassi registrati a ' + monthName(ym) + ': ' + euro(inc) + ' → ' + euro(inc * keep) + ' netti.' }));
    lines.appendChild(el('li', { class: 'adm-muted', text: 'Contano i canoni mensili dei clienti attivi, dal mese in cui partono. Ore extra e pacchetti annuali non sono inclusi.' }));
    out.appendChild(lines);
  }

  // oggi e settimana (lunedì–domenica) sono sempre quelli veri; mese e anno seguono il calendario.
  // L'anno va dal 1° gennaio al 31 dicembre, come l'anno fiscale: a gennaio si riparte da 0.
  function renderRevPeriods() {
    var today = todayIso(), list = state.rev.list, ym = state.rev.month, y = ym.slice(0, 4);
    // la settimana (lunedì–domenica) è quella del giorno scelto nel calendario
    var sel = state.rev.day || today;
    var weekOf = function (k) { return addDays(k, -((dayDate(k).getUTCDay() + 6) % 7)); };
    var wFrom = weekOf(sel), wTo = addDays(wFrom, 6);
    var dfShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    var wRange = dfShort.format(dayDate(wFrom)) + ' – ' + dfShort.format(dayDate(wTo)) + (wTo.slice(0, 4) !== today.slice(0, 4) ? ' ' + wTo.slice(0, 4) : '');
    var monthName = dfMonth.format(dayDate(ym + '-01'));
    var periods = [
      { label: sel === today ? 'Oggi' : 'Giorno · ' + dfLong.format(dayDate(sel)), test: function (k) { return k === sel; } },
      { label: (wFrom === weekOf(today) ? 'Questa settimana · ' : 'Settimana · ') + wRange, test: function (k) { return k >= wFrom && k <= wTo; } },
      { label: (ym === today.slice(0, 7) ? 'Questo mese · ' : 'Mese · ') + monthName, test: function (k) { return k.slice(0, 7) === ym; } },
      { label: (y === today.slice(0, 4) ? 'Quest\'anno · ' : 'Anno ') + y + ' (1 gen – 31 dic)', test: function (k) { return k.slice(0, 4) === y; } }
    ];
    var box = $('#revPeriods'); box.textContent = '';
    periods.forEach(function (pd) {
      var inPeriod = list.filter(function (p) { return pd.test(p.day); }), s = sumBy(inPeriod), who = payersOf(inPeriod);
      var rows = el('ul', { class: 'adm-rev__methods' });
      REV_METHODS.forEach(function (m) {
        var v = s.by[m.key];
        if (!v) return;
        rows.appendChild(el('li', null, [
          el('span', { class: 'adm-rev__dot adm-rev__dot--' + m.cls, 'aria-hidden': 'true' }),
          el('span', { text: m.label + (v.count > 1 ? ' (' + v.count + ')' : '') }),
          el('strong', { text: euro(v.cents / 100) })
        ]));
      });
      if (!s.count) rows.appendChild(el('li', { class: 'adm-muted', text: 'Nessun incasso' }));
      box.appendChild(el('div', { class: 'adm-stat adm-rev__period' }, [
        el('span', { class: 'adm-stat__l', text: pd.label }),
        el('span', { class: 'adm-stat__n', text: euro(s.total / 100) }),
        who ? el('span', { class: 'adm-rev__who', text: clientsLabel(who) + (who === 1 ? ' ha pagato' : ' hanno pagato') }) : null,
        rows
      ]));
    });
  }

  function renderRevCalendar() {
    var ym = state.rev.month, first = ym + '-01', today = todayIso();
    $('#revMonth').textContent = dfMonth.format(dayDate(first)).replace(/^./, function (c) { return c.toUpperCase(); });
    var grid = $('#revGrid'); grid.textContent = '';
    ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].forEach(function (d) { grid.appendChild(el('span', { class: 'adm-rev__wd', role: 'columnheader', text: d })); });
    var lead = (dayDate(first).getUTCDay() + 6) % 7;
    for (var i = 0; i < lead; i++) grid.appendChild(el('span', { class: 'adm-rev__blank', 'aria-hidden': 'true' }));
    var byDay = {};
    state.rev.list.forEach(function (p) { if (p.day.slice(0, 7) === ym) (byDay[p.day] = byDay[p.day] || []).push(p); });
    var monthTotal = 0;
    for (var k = first; k.slice(0, 7) === ym; k = addDays(k, 1)) {
      var ps = byDay[k] || [], s = sumBy(ps), who = payersOf(ps);
      monthTotal += s.total;
      var dots = el('span', { class: 'adm-rev__dots', 'aria-hidden': 'true' });
      REV_METHODS.forEach(function (m) { if (s.by[m.key]) dots.appendChild(el('span', { class: 'adm-rev__dot adm-rev__dot--' + m.cls })); });
      var btn = el('button', {
        type: 'button', role: 'gridcell',
        class: 'adm-rev__d' + (k === today ? ' is-today' : '') + (k === state.rev.day ? ' is-sel' : '') + (ps.length ? ' has-pay' : ''),
        'aria-pressed': String(k === state.rev.day),
        'aria-label': dfLong.format(dayDate(k)) + (ps.length ? ': ' + euro(s.total / 100) + ', ' + clientsLabel(who) : ': nessun incasso')
      }, [
        el('span', { class: 'adm-rev__n', text: String(Number(k.slice(8))) }),
        ps.length ? el('span', { class: 'adm-rev__amt', text: euro(s.total / 100).replace(/,00\s?€$/, ' €') }) : null,
        who ? el('span', { class: 'adm-rev__cnt' }, [String(who), el('span', { class: 'adm-rev__cntl', text: who === 1 ? ' cliente' : ' clienti' })]) : null,
        dots
      ]);
      (function (day) { btn.addEventListener('click', function () { state.rev.day = day; renderRevPeriods(); renderRevCalendar(); renderRevDay(); }); })(k);
      grid.appendChild(btn);
    }
    var lg = $('#revLegend'); lg.textContent = '';
    REV_METHODS.forEach(function (m) { lg.appendChild(el('span', null, [el('span', { class: 'adm-rev__dot adm-rev__dot--' + m.cls, 'aria-hidden': 'true' }), m.label])); });
    lg.appendChild(el('strong', { class: 'adm-rev__mtot', text: 'Totale del mese: ' + euro(monthTotal / 100) }));
  }

  function renderRevDay() {
    var k = state.rev.day, box = $('#revDay'); box.textContent = '';
    var ps = state.rev.list.filter(function (p) { return p.day === k; }).slice().reverse();
    var s = sumBy(ps);
    box.appendChild(el('div', { class: 'adm-rev__dayhead' }, [
      el('h2', { class: 'adm-h2', text: dfLong.format(dayDate(k)).replace(/^./, function (c) { return c.toUpperCase(); }) }),
      el('strong', { text: euro(s.total / 100) })
    ]));
    if (!ps.length) { box.appendChild(el('p', { class: 'adm-muted', text: 'Nessun pagamento ricevuto in questo giorno.' })); return; }
    var sub = el('div', { class: 'adm-badges' });
    REV_METHODS.forEach(function (m) { var v = s.by[m.key]; if (v) sub.appendChild(badge(m.label + ': ' + euro(v.cents / 100) + (v.count > 1 ? ' (' + v.count + ')' : ''), 'muted')); });
    box.appendChild(sub);
    var tb = el('tbody');
    ps.forEach(function (p) {
      var c = p.client_id && clientById(p.client_id);
      var name = c ? el('button', { class: 'adm-link', type: 'button', text: c.business_name }) : el('span', { class: 'adm-muted', text: p.client_id ? 'Cliente eliminato' : 'Pagamento Stripe non collegato' });
      if (c) name.addEventListener('click', function () { openClient(c.id, 'payments'); });
      var m = REV_METHODS.filter(function (x) { return x.key === p.method; })[0] || { label: p.method, cls: 'omaggio' };
      tb.appendChild(el('tr', null, [
        // l'ora è vera solo per Stripe: bonifici e contanti si segnano con il giorno
        el('td', { class: 'adm-muted', text: p.method === 'stripe' ? dfHour.format(new Date(p.paid_at)) : '–' }),
        el('td', null, [name]),
        el('td', { text: payWhat(p) }),
        el('td', null, [el('span', { class: 'adm-rev__how' }, [el('span', { class: 'adm-rev__dot adm-rev__dot--' + m.cls, 'aria-hidden': 'true' }), m.label])]),
        el('td', { class: 'adm-rev__eur', text: euro(p.amount_cents / 100) })
      ]));
    });
    box.appendChild(el('div', { class: 'adm-table-wrap' }, [el('table', { class: 'adm-table' }, [
      el('thead', null, [el('tr', null, [
        el('th', { scope: 'col', text: 'Ora' }), el('th', { scope: 'col', text: 'Attività' }), el('th', { scope: 'col', text: 'Cosa' }),
        el('th', { scope: 'col', text: 'Come ha pagato' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Importo' })
      ])]),
      tb
    ])]));
  }
  /* ---------- clienti paganti mese per mese, nell'anno del calendario ---------- */
  // clienti con un canone; chi ha disdetto conta come pagante fino alla fine dell'ultimo periodo pagato (until)
  function revAll() {
    var lastPay = {};
    state.rev.list.forEach(function (p) { if (p.client_id && p.amount_cents > 0 && !isWorkPay(p)) lastPay[p.client_id] = p; });
    return (state.clients || []).filter(function (c) {
      return c.payment_method !== 'regalo' && Number(c.monthly_rate) > 0 && c.contract_start_date;
    }).map(function (c) {
      var lp = lastPay[c.id], until = null;
      if (c.subscription_status === 'scaduto') until = lp ? plusMonthsDay(lp.day, Math.max(1, lp.months || 0)) : c.contract_start_date;
      return { c: c, until: until };
    });
  }
  function renderRevClients() {
    var box = $('#revClients'); if (!box) return;
    box.textContent = '';
    var y = state.rev.month.slice(0, 4), today = todayIso();
    var payY = state.rev.list.filter(function (p) { return p.day.slice(0, 4) === y; });
    var all = revAll();
    box.appendChild(el('div', null, [
      el('h2', { class: 'adm-h2', text: 'Clienti paganti mese per mese · ' + y }),
      el('p', { class: 'adm-hint', text: 'Paganti a fine mese: clienti con un canone (non in regalo) iniziati entro la fine del mese e non ancora disdetti; chi disdice conta fino alla fine dell’ultimo periodo pagato. «Disdette»: clienti il cui ultimo periodo pagato finisce nel mese. «Hanno pagato»: clienti diversi con un incasso nel mese (chi ha il pacchetto annuale paga solo alla firma). «Non riusciti»: pagamenti con carta o SEPA falliti e non ancora recuperati. Tocca un mese per aprirlo nel calendario.' })
    ]));
    var tb = el('tbody'), totNew = 0, totGone = 0, totFailed = 0, totDays = 0, totCents = 0, last = null;
    for (var m = 1; m <= 12; m++) {
      var ym = y + '-' + (m < 10 ? '0' : '') + m, end = isoDay(new Date(Date.UTC(+y, m, 0, 12)));
      var act = all.filter(function (x) { return x.c.contract_start_date <= end && (!x.until || x.until > end); });
      var isNew = all.filter(function (x) { return x.c.contract_start_date.slice(0, 7) === ym; }).length;
      var gone = all.filter(function (x) { return x.until && x.until.slice(0, 7) === ym; }).length;
      var stripe = act.filter(function (x) { return x.c.payment_method === 'stripe'; }).length;
      var failed = state.rev.failed.filter(function (f) { return f.day.slice(0, 7) === ym; }).length;
      var inM = payY.filter(function (p) { return p.day.slice(0, 7) === ym; }), s = sumBy(inM);
      var days = {}; inM.forEach(function (p) { if (p.amount_cents > 0) days[p.day] = true; });
      var nDays = Object.keys(days).length;
      totNew += isNew; totGone += gone; totFailed += failed; totDays += nDays; totCents += s.total; last = act.length;
      var name = dfMonth.format(dayDate(ym + '-01')).replace(/\s*\d{4}$/, '').replace(/^./, function (c) { return c.toUpperCase(); });
      var go = el('button', { class: 'adm-link', type: 'button', text: name });
      (function (k) { go.addEventListener('click', function () {
        state.rev.month = k; state.rev.day = k === today.slice(0, 7) ? today : k + '-01';
        renderRevPeriods(); renderRevCalendar(); renderRevDay(); renderRevClients();
        var cal = document.querySelector('.adm-rev__cal'); if (cal) cal.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }); })(ym);
      tb.appendChild(el('tr', { class: (ym === state.rev.month ? 'is-sel' : '') + (ym > today.slice(0, 7) ? ' is-future' : '') }, [
        el('td', null, [go]),
        el('td', { class: 'adm-rev__eur', text: String(isNew) }),
        el('td', { class: 'adm-rev__eur' + (gone ? ' adm-rev__gone' : ''), text: String(gone) }),
        el('td', { class: 'adm-rev__eur' }, [el('strong', { text: String(act.length) })]),
        el('td', { class: 'adm-rev__eur', text: String(stripe) }),
        el('td', { class: 'adm-rev__eur', text: String(act.length - stripe) }),
        el('td', { class: 'adm-rev__eur', text: String(payersOf(inM)) }),
        el('td', { class: 'adm-rev__eur' + (failed ? ' adm-rev__gone' : ''), text: String(failed) }),
        el('td', { class: 'adm-rev__eur', text: nDays + (nDays ? ' · max ' + Math.max.apply(null, Object.keys(days).map(function (k) { return payersOf(inM.filter(function (p) { return p.day === k; })); })) + ' in un giorno' : '') }),
        el('td', { class: 'adm-rev__eur', text: euro(s.total / 100) })
      ]));
    }
    var foot = el('tfoot', null, [el('tr', null, [
      el('th', { scope: 'row', text: 'Anno ' + y }),
      el('td', { class: 'adm-rev__eur', text: String(totNew) }),
      el('td', { class: 'adm-rev__eur', text: String(totGone) }),
      el('td', { class: 'adm-rev__eur' }, [el('strong', { text: String(last) })]),
      el('td', { colspan: '2' }),
      el('td', { class: 'adm-rev__eur', text: String(payersOf(payY)) }),
      el('td', { class: 'adm-rev__eur', text: String(totFailed) }),
      el('td', { class: 'adm-rev__eur', text: String(totDays) }),
      el('td', { class: 'adm-rev__eur' }, [el('strong', { text: euro(totCents / 100) })])
    ])]);
    box.appendChild(el('div', { class: 'adm-table-wrap' }, [el('table', { class: 'adm-table adm-rev__ctable' }, [
      el('thead', null, [el('tr', null, [
        el('th', { scope: 'col', text: 'Mese' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Nuovi' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Disdette' }),
        el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Paganti a fine mese' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Mensili Stripe' }),
        el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Bonifico o contanti' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Hanno pagato' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Non riusciti' }),
        el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Giorni con incassi' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Incassi' })
      ])]),
      tb, foot
    ])]));
    renderRevTax(); renderRevHealth();
  }
  function revMove(n) {
    var d = dayDate(state.rev.month + '-01'); d.setUTCMonth(d.getUTCMonth() + n);
    state.rev.month = isoDay(d).slice(0, 7);
    renderRevPeriods();
    renderRevCalendar();
    renderRevClients();
  }
  $('#revPrev').addEventListener('click', function () { revMove(-1); });
  $('#revNext').addEventListener('click', function () { revMove(1); });
  // anno e mese dal pannello: 9 anni e 12 mesi, poi il giorno si tocca nella griglia
  NoiflaCal.picker({
    anchor: $('#revMonth'),
    get: function () { return state.rev.month; },
    pick: function (ym) {
      var today = todayIso();
      state.rev.month = ym;
      state.rev.day = ym === today.slice(0, 7) ? today : ym + '-01';
      renderRevPeriods(); renderRevCalendar(); renderRevDay(); renderRevClients();
    }
  });
  $('#revToday').addEventListener('click', function () { state.rev.month = todayIso().slice(0, 7); state.rev.day = todayIso(); renderRevPeriods(); renderRevCalendar(); renderRevDay(); renderRevClients(); });

  /* ---------- aggiunte: disdette, scadenze, appuntamenti di oggi, ore lavorate, tasse, esportazioni ---------- */
  var REASON = { chiusura: 'Ha chiuso o venduto l’attività', non_serve: 'Il sito non gli serve più', prezzo: 'Costa troppo',
    concorrenza: 'Va da un altro', pagamento: 'Non ha più pagato', altro: 'Altro' };
  var DL_KIND = { dominio: 'Dominio', email: 'Email', google: 'Scheda Google', hosting: 'Hosting', certificato: 'Certificato o licenza', altro: 'Altro' };
  var OUTCOME = { firmato: 'Firmato', ci_pensa: 'Ci pensa', no: 'Non interessato' };
  var WORK_CAT = [{ key: 'modifica_inclusa', label: 'Modifiche incluse' }, { key: 'extra_preventivo', label: 'Lavori a pagamento' }, { key: 'bug_assistenza', label: 'Assistenza' }];
  state.cancel = {}; state.deadlines = []; state.apptsToday = []; state.work = []; state.workMonth = null;
  state.careDone = {}; state.visitsPrev = {}; state.careReady = false;

  function capFirst(t) { return String(t).replace(/^./, function (c) { return c.toUpperCase(); }); }
  // stesso giorno del mese, n mesi dopo (31 gen + 1 mese = 28/29 feb)
  function plusMonthsDay(k, n) {
    var d = dayDate(k.slice(0, 8) + '01'); d.setUTCMonth(d.getUTCMonth() + n);
    var t = isoDay(d).slice(0, 8), dd = Math.min(+k.slice(8), new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7), 0)).getUTCDate());
    return t + (dd < 10 ? '0' : '') + dd;
  }
  function monthLast(ym) { return addDays(plusMonthsDay(ym + '-01', 1), -1); }
  function daysBetween(a, b) { return Math.round((dayDate(b) - dayDate(a)) / 86400000); }
  function isWorkPay(p) { return !!p.note && p.note.indexOf('Lavoro a ore') === 0; }
  function fmtDays(n) { return n.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + (n === 1 ? ' giorno' : ' giorni'); }
  // senza la migrazione «gestionale_completo» il resto del gestionale funziona lo stesso
  function safeAll(make) { return fetchAll(make).catch(function () { return null; }); }

  async function loadExtras() {
    var today = todayIso();
    var res = await Promise.all([
      safeAll(function () { return sb.from('client_cancellations').select('*').order('client_id'); }),
      safeAll(function () { return sb.from('client_deadlines').select('*').order('due_on').order('id'); }),
      sb.from('appointments').select('id, starts_at, duration_min, title, place, phone, done, outcome')
        .gte('starts_at', addDays(today, -1) + 'T00:00:00Z').lt('starts_at', addDays(today, 2) + 'T00:00:00Z').order('starts_at'),
      safeAll(function () { return sb.from('ticket_work').select('id, ticket_id, worked_on, minutes').order('id'); }),
      safeAll(function () { return sb.from('client_reminders').select('client_id, key').order('client_id'); }),
      sb.rpc('client_visit_totals', { p_from: prevMonthFirst(today), p_to: addDays(today.slice(0, 8) + '01', -1) })
    ]);
    state.extrasReady = res[0] !== null;
    state.cancel = {}; (res[0] || []).forEach(function (x) { state.cancel[x.client_id] = x; });
    state.deadlines = res[1] || [];
    state.apptsToday = ((res[2] && res[2].data) || []).filter(function (a) { return dayKey.format(new Date(a.starts_at)) === today; });
    state.work = res[3] || [];
    state.careReady = res[4] !== null;
    state.careDone = {}; (res[4] || []).forEach(function (x) { state.careDone[x.client_id + '|' + x.key] = true; });
    state.visitsPrev = {}; ((res[5] && !res[5].error && res[5].data) || []).forEach(function (x) { state.visitsPrev[x.client_id] = x; });
  }
  function prevMonthFirst(k) { return plusMonthsDay(k.slice(0, 8) + '01', -1); }

  /* file per Excel: separatore «;», virgola per i decimali, UTF-8 con BOM (Excel italiano lo apre senza domande) */
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    // niente formule nascoste nei nomi (numeri di telefono e importi restano come sono)
    if (/^[=@]/.test(s) || (/^[+\-]/.test(s) && !/^[+\-]?[\d\s.,()]+$/.test(s))) s = '\'' + s;
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csvMoney(cents) { return (cents / 100).toFixed(2).replace('.', ','); }
  function downloadCsv(name, head, rows) {
    var text = '﻿' + [head].concat(rows).map(function (r) { return r.map(csvCell).join(';'); }).join('\r\n');
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    var a = el('a', { href: url, download: name, hidden: 'hidden' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }
  $('#clientExport').addEventListener('click', function () {
    var rows = (state.lastClientRows || []).map(function (c) {
      var k = state.cancel[c.id];
      return [c.business_name, c.contact_name, c.phone, c.email, c.site_url, LABEL.plan[c.plan], csvMoney(Math.round(Number(c.monthly_rate || 0) * 100)),
        methodName(c), LABEL.sub[c.subscription_status], c.contract_start_date ? fmtDate(c.contract_start_date) : '', c.paid_until ? fmtDate(c.paid_until) : '',
        c.paid_months_count, k ? REASON[k.reason] : '', k ? fmtDate(k.cancelled_on) : ''];
    });
    if (!rows.length) { toast('Nessun cliente da scaricare', true); return; }
    downloadCsv('clienti-noifla-' + todayIso() + '.csv', ['Attività', 'Referente', 'Telefono', 'Email', 'Sito', 'Piano', 'Tariffa €', 'Metodo',
      'Stato', 'Inizio contratto', 'Coperto fino al', 'Mensilità', 'Motivo disdetta', 'Disdetta dal'], rows);
    toast(rows.length === 1 ? '1 cliente scaricato' : rows.length + ' clienti scaricati');
  });
  function exportPayments(list, name) {
    var rows = list.filter(function (p) { return p.amount_cents > 0; }).map(function (p) {
      var c = p.client_id && clientById(p.client_id);
      var m = REV_METHODS.filter(function (x) { return x.key === p.method; })[0];
      return [fmtDate(p.day), p.method === 'stripe' ? dfHour.format(new Date(p.paid_at)) : '',
        c ? c.business_name : (p.client_id ? 'Cliente eliminato' : 'Pagamento Stripe non collegato'), payWhat(p), m ? m.label : p.method,
        csvMoney(p.amount_cents), p.note || ''];
    });
    if (!rows.length) { toast('Nessun incasso in questo periodo', true); return; }
    downloadCsv(name, ['Data', 'Ora', 'Cliente', 'Cosa', 'Metodo', 'Importo €', 'Nota'], rows);
    toast(rows.length === 1 ? '1 incasso scaricato' : rows.length + ' incassi scaricati');
  }

  /* ---------- disdetta con il motivo ---------- */
  function renderCancelInfo(c) {
    var info = $('#cancelInfo'), k = c && state.cancel[c.id], gone = !!c && c.subscription_status === 'scaduto';
    $('#cancelBox').hidden = true;
    info.hidden = !gone;
    info.textContent = gone ? (k ? 'Disdetta dal ' + fmtDate(k.cancelled_on) + ': ' + REASON[k.reason] + (k.note ? ' — ' + k.note : '') + '.'
      : 'Disdetta senza motivo segnato.') : '';
  }
  $('#cancelAbort').addEventListener('click', function () { $('#cancelBox').hidden = true; });
  $('#cancelConfirm').addEventListener('click', async function () {
    var c = state.current; if (!c) return;
    var msg = 'Segnare la disdetta di ' + c.business_name + ' («' + REASON[$('#cReason').value] + '»)?\n\nPassa tra le disdette: niente più avvisi di pagamento, niente nuovi ticket. Dati, pagamenti e note restano.' +
      (isStripe(c) && c.stripe_subscription_id ? '\n\nRicordati di annullare l\'abbonamento su Stripe (Dashboard → Clienti → Abbonamento → Annulla), altrimenti continua ad addebitare.' : '') +
      (c.payment_method === 'bonifico' && c.transfer_kind === 'periodico' ? '\n\nRicordagli di disattivare il bonifico periodico.' : '') +
      (c.package_status === 'attivo' || c.package_status === 'in_attesa' ? '\n\nHa un pacchetto annuale aperto: chiudilo dalla scheda «Pacchetto annuale».' : '');
    if (!confirm(msg)) return;
    var btn = this; btn.disabled = true;
    var r = await sb.from('clients').update({ subscription_status: 'scaduto' }).eq('id', c.id).select('id').single();
    if (r.error) { btn.disabled = false; clientError(errText(r.error)); return; }
    var k = await sb.from('client_cancellations').upsert({ client_id: c.id, reason: $('#cReason').value,
      note: $('#cNote').value.trim() || null, cancelled_on: $('#cDay').value || todayIso() });
    btn.disabled = false;
    toast(c.business_name + ' spostato tra le disdette' + (k.error ? ' (motivo non salvato: ' + errText(k.error) + ')' : ''));
    await refreshAll();
    if (state.current) fillForm(state.current);
  });

  /* ---------- scadenze tecniche ---------- */
  function dlTitle(d) { return DL_KIND[d.kind] + (d.label ? ' · ' + d.label : ''); }
  function dlBadge(d) {
    var n = daysBetween(todayIso(), d.due_on);
    if (n < 0) return badge('scaduta da ' + (-n) + (n === -1 ? ' giorno' : ' giorni'), 'bad');
    if (n === 0) return badge('scade oggi', 'bad');
    return badge('tra ' + n + (n === 1 ? ' giorno' : ' giorni'), n <= 7 ? 'warn-strong' : n <= 30 ? 'warn' : 'muted');
  }
  async function reloadDeadlines() {
    var list = await safeAll(function () { return sb.from('client_deadlines').select('*').order('due_on').order('id'); });
    state.deadlines = list || [];
    renderDeadlines(); renderClientDeadlines();
  }
  async function renewDeadline(d) {
    var next = d.every_months ? plusMonthsDay(d.due_on, d.every_months) : null, r;
    if (next) r = await sb.from('client_deadlines').update({ due_on: next }).eq('id', d.id);
    else {
      if (!confirm('«' + dlTitle(d) + '» non si ripete: la tolgo dalle scadenze?')) return;
      r = await sb.from('client_deadlines').delete().eq('id', d.id);
    }
    if (r.error) { toast(errText(r.error), true); return; }
    toast(next ? 'Rinnovata: prossima scadenza il ' + fmtDate(next) : 'Scadenza tolta');
    await reloadDeadlines();
  }
  function renderDeadlines() {
    var box = $('#deadlineBox'), limit = addDays(todayIso(), 30);
    var list = state.deadlines.filter(function (d) {
      var c = clientById(d.client_id);
      return c && c.subscription_status !== 'scaduto' && d.due_on <= limit;
    });
    box.textContent = ''; box.hidden = !list.length;
    if (!list.length) return;
    box.appendChild(el('p', null, [el('strong', { text: list.length === 1 ? '1 scadenza entro 30 giorni' : list.length + ' scadenze entro 30 giorni' }),
      document.createTextNode(': rinnova prima che scadano, poi premi «Rinnovato».')]));
    var ul = el('ul', { class: 'adm-late' });
    list.slice(0, 30).forEach(function (d) {
      var c = clientById(d.client_id);
      var name = el('button', { class: 'adm-link', type: 'button', text: c.business_name });
      name.addEventListener('click', function () { openClient(c.id, 'deadlines'); });
      var ok = el('button', { class: 'pill pill--sm', type: 'button', text: 'Rinnovato' });
      ok.addEventListener('click', function () { renewDeadline(d); });
      ul.appendChild(el('li', null, [name, ' ', el('span', { text: dlTitle(d) + ' · ' + fmtDate(d.due_on) }), ' ', dlBadge(d), ' ', ok]));
    });
    if (list.length > 30) ul.appendChild(el('li', { class: 'adm-muted', text: 'e altre ' + (list.length - 30) + '…' }));
    box.appendChild(ul);
  }
  function renderClientDeadlines() {
    var c = state.current, ol = $('#dlList');
    ol.textContent = '';
    if (!c) return;
    if (!state.extrasReady) { ol.appendChild(el('li', { class: 'adm-error', text: 'Manca la migrazione del database «gestionale_completo».' })); return; }
    var list = state.deadlines.filter(function (d) { return d.client_id === c.id; });
    if (!list.length) { ol.appendChild(el('li', { class: 'adm-muted', text: 'Nessuna scadenza. Aggiungi il dominio del sito per non dimenticare il rinnovo.' })); return; }
    list.forEach(function (d) {
      var ok = el('button', { class: 'pill pill--sm', type: 'button', text: 'Rinnovato' });
      ok.addEventListener('click', function () { renewDeadline(d); });
      var del = el('button', { class: 'adm-link', type: 'button', text: 'Elimina' });
      del.addEventListener('click', async function () {
        if (!confirm('Eliminare la scadenza «' + dlTitle(d) + '» del ' + fmtDate(d.due_on) + '?')) return;
        var r = await sb.from('client_deadlines').delete().eq('id', d.id);
        if (r.error) { toast(errText(r.error), true); return; }
        toast('Scadenza eliminata');
        reloadDeadlines();
      });
      ol.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__meta' }, [el('strong', { text: fmtDate(d.due_on) }), dlBadge(d),
          el('span', { class: 'adm-muted', text: d.every_months ? 'si rinnova ogni ' + d.every_months + ' mesi' : 'una volta sola' })]),
        el('div', { class: 'adm-log__row' }, [
          el('div', null, [el('strong', { text: dlTitle(d) }), d.note ? el('p', { class: 'adm-muted', text: d.note }) : null]),
          el('div', { class: 'adm-log__ctl' }, [ok, del])
        ])
      ]));
    });
  }
  $('#dlForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var c = state.current; if (!c) return;
    var due = $('#dlDue').value, every = parseInt($('#dlEvery').value, 10);
    if (!due) { toast('Scegli il giorno della scadenza', true); $('#dlDue').focus(); return; }
    $('#dlSave').disabled = true;
    var r = await sb.from('client_deadlines').insert({ client_id: c.id, kind: $('#dlKind').value, due_on: due,
      every_months: every >= 1 && every <= 120 ? every : null, label: $('#dlLabel').value.trim() || null, note: $('#dlNote').value.trim() || null });
    $('#dlSave').disabled = false;
    if (r.error) { toast(errText(r.error), true); return; }
    $('#dlForm').reset(); $('#dlEvery').value = '12';
    toast('Scadenza aggiunta');
    reloadDeadlines();
  });

  /* ---------- appuntamenti di oggi (dalla ricerca clienti) ---------- */
  function renderApptToday() {
    var box = $('#apptToday'), list = state.apptsToday;
    box.textContent = ''; box.hidden = !list.length;
    if (!list.length) return;
    var done = list.filter(function (a) { return a.done; }).length;
    box.appendChild(el('div', { class: 'adm-today__head' }, [
      el('h2', { class: 'adm-h2', text: 'Appuntamenti di oggi' }),
      el('span', { class: 'adm-hint', text: list.length + (list.length === 1 ? ' appuntamento' : ' appuntamenti') + (done ? ', ' + done + ' già fatti' : '') }),
      el('a', { class: 'pill pill--sm', href: 'ricerca.html#apptBox', text: 'Apri il calendario' })
    ]));
    var ul = el('ul', { class: 'adm-today__list' });
    list.forEach(function (a) {
      var s = new Date(a.starts_at), e = new Date(s.getTime() + a.duration_min * 60000);
      ul.appendChild(el('li', { class: a.done ? 'is-done' : null }, [
        el('strong', { class: 'adm-today__time', text: dfHour.format(s) + '–' + dfHour.format(e) }),
        el('span', { text: a.title }),
        a.place ? el('a', { class: 'adm-muted', href: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a.place), target: '_blank', rel: 'noopener noreferrer', text: a.place }) : null,
        a.phone ? el('a', { class: 'adm-muted', href: 'tel:' + a.phone.replace(/\s/g, ''), text: a.phone }) : null,
        a.outcome ? badge(OUTCOME[a.outcome], a.outcome === 'firmato' ? 'ok' : 'muted') : a.done ? badge('Fatto', 'muted') : null
      ]));
    });
    box.appendChild(ul);
  }

  /* ---------- promemoria per i clienti già consegnati ---------- */
  // Pasqua (calcolo gregoriano), «AAAA-MM-GG»
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
      l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (da < 10 ? '0' : '') + da;
  }
  // le feste dell'anno: da quando a quando ricordarle (circa 3–4 settimane prima)
  function holidays(y) {
    var e = easter(y);
    return [
      { key: 'natale-' + y, name: 'Natale', what: 'gli orari delle feste di Natale', from: y + '-12-01', to: y + '-12-20' },
      { key: 'pasqua-' + y, name: 'Pasqua', what: 'gli orari di Pasqua e Pasquetta', from: addDays(e, -28), to: addDays(e, -7) },
      { key: 'ferragosto-' + y, name: 'Ferragosto', what: 'gli orari di Ferragosto e le eventuali ferie', from: y + '-07-15', to: y + '-08-08' }
    ];
  }
  function greetName(c) { return String(c.contact_name || '').trim().split(/\s+/)[0] || c.business_name; }
  function careItems() {
    var t = todayIso(), y = +t.slice(0, 4), out = [];
    var ym = prevMonthFirst(t).slice(0, 7), mName = dfMonth.format(dayDate(ym + '-01')).replace(/\s*\d{4}$/, '');
    var hol = holidays(y).filter(function (h) { return t >= h.from && t <= h.to; });
    state.clients.forEach(function (c) {
      if (c.subscription_status === 'scaduto' || !c.contract_start_date) return;
      var start = c.contract_start_date, who = greetName(c), base = c.plan === 'piano_base';
      var done = function (k) { return state.careDone[c.id + '|' + k]; };
      var push = function (k, title, detail, msg) { if (!done(k)) out.push({ c: c, key: k, title: title, detail: detail, msg: msg }); };
      // una settimana dopo la consegna
      if (t >= addDays(start, 7) && t <= addDays(start, 30))
        push('consegna', 'Chiedi come va', 'Online dal ' + fmtDate(start) + ' (' + daysBetween(start, t) + ' giorni fa)',
          'Ciao ' + who + ', è passata una settimana da quando il sito è online: tutto bene? Qualcuno ti ha già detto che ti ha trovato su internet? Se c\u2019è qualcosa da cambiare scrivimi pure, ci penso io.');
      // compleanno del sito: da 10 giorni prima a 7 giorni dopo
      var years = Math.floor(daysBetween(start, addDays(t, 10)) / 365.25);
      if (years >= 1) {
        var ann = plusMonthsDay(start, 12 * years);
        if (t >= addDays(ann, -10) && t <= addDays(ann, 7))
          push('compleanno-' + ann.slice(0, 4), 'Compleanno del sito: ' + years + (years === 1 ? ' anno' : ' anni'), 'Il ' + fmtDate(ann),
            'Ciao ' + who + ', ' + (t < ann ? 'il ' + fmtDate(ann) + ' ' : 'in questi giorni ') + 'il sito di ' + c.business_name + ' compie ' + (years === 1 ? 'un anno' : years + ' anni') + '! Grazie per la fiducia. Se c\u2019è qualcosa che vorresti rinfrescare, una foto nuova o un testo da aggiornare, dimmelo pure.');
      }
      // feste: a chi era già cliente prima che iniziasse il promemoria
      hol.forEach(function (h) {
        if (start > h.from) return;
        push(h.key, h.name + ': orari delle feste', 'Da chiedere entro il ' + fmtDate(h.to),
          'Ciao ' + who + ', si avvicina ' + h.name + ': vuoi che metta sul sito ' + h.what + '? Mandami giorni e orari e li aggiorno io.' +
          (base ? ' Con il piano Base la modifica è a ore: prima ti mando la stima.' : ''));
      });
      // riepilogo del mese scorso, nei primi 10 giorni del mese
      var v = state.visitsPrev[c.id];
      if (+t.slice(8) <= 10 && v && v.visitors > 0)
        push('riepilogo-' + ym, 'Riepilogo di ' + mName, v.visitors + ' visitatori, ' + v.chiama + ' chiamate, ' + v.whatsapp + ' WhatsApp',
          'Ciao ' + who + ', ecco com\u2019è andato il tuo sito a ' + mName + ': ' + v.visitors + (v.visitors === 1 ? ' persona l\u2019ha visitato' : ' persone l\u2019hanno visitato') +
          (v.chiama ? ', ' + v.chiama + (v.chiama === 1 ? ' ha premuto' : ' hanno premuto') + ' «Chiama»' : '') +
          (v.whatsapp ? ', ' + v.whatsapp + (v.whatsapp === 1 ? ' ti ha scritto' : ' ti hanno scritto') + ' su WhatsApp dal sito' : '') +
          '. Se vuoi aggiungere qualcosa per il prossimo mese, scrivimi pure.');
    });
    return out;
  }
  function copyText(text, okMsg) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
      function () { toast(okMsg || 'Messaggio copiato'); },
      function () { toast('Il browser non ha permesso di copiare il testo', true); });
  }
  async function careDone(it, btn) {
    btn.disabled = true;
    var r = await sb.from('client_reminders').upsert({ client_id: it.c.id, key: it.key }, { onConflict: 'client_id,key', ignoreDuplicates: true });
    btn.disabled = false;
    if (r.error) { toast(errText(r.error), true); return; }
    state.careDone[it.c.id + '|' + it.key] = true;
    toast('Fatto: ' + it.c.business_name);
    renderCare();
  }
  function renderCare() {
    var box = $('#careBox'); if (!box) return;
    box.textContent = '';
    var list = state.careReady ? careItems() : [];
    box.hidden = !list.length;
    if (!list.length) return;
    box.appendChild(el('div', { class: 'adm-today__head' }, [
      el('h2', { class: 'adm-h2', text: 'Da fare per i clienti' }),
      el('span', { class: 'adm-hint', text: list.length === 1 ? '1 messaggio da mandare' : list.length + ' messaggi da mandare' })
    ]));
    var ul = el('ul', { class: 'adm-today__list' });
    list.slice(0, 40).forEach(function (it) {
      var btns = el('div', { class: 'adm-care__btns' });
      var wa = waLink(it.c.phone, it.msg);
      if (wa) btns.appendChild(el('a', { class: 'pill pill--sm pill--solid', href: wa, target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
      var cp = el('button', { class: 'pill pill--sm', type: 'button', text: 'Copia messaggio' });
      cp.addEventListener('click', function () { copyText(it.msg); });
      var op = el('button', { class: 'pill pill--sm', type: 'button', text: 'Apri il cliente' });
      op.addEventListener('click', function () { openClient(it.c.id, it.key.indexOf('riepilogo') === 0 ? 'visits' : 'data'); });
      var ok = el('button', { class: 'pill pill--sm', type: 'button', text: 'Fatto' });
      ok.addEventListener('click', function () { careDone(it, ok); });
      btns.appendChild(cp); btns.appendChild(op); btns.appendChild(ok);
      ul.appendChild(el('li', null, [
        el('div', { class: 'adm-care__title' }, [el('strong', { text: it.c.business_name + ' · ' + it.title }), el('span', { text: it.detail })]),
        btns
      ]));
    });
    if (list.length > 40) ul.appendChild(el('li', { class: 'adm-muted', text: 'e altri ' + (list.length - 40) + '…' }));
    box.appendChild(ul);
  }

  /* ---------- visite al sito del cliente ---------- */
  async function loadClientVisits() {
    var c = state.current, body = $('#cvBody'), acts = $('#cvActions'), intro = $('#cvIntro');
    body.textContent = ''; acts.textContent = '';
    if (!c) return;
    intro.textContent = c.site_url
      ? 'Visite a ' + c.site_url.replace(/^https?:\/\//, '').replace(/\/$/, '') + ' negli ultimi 6 mesi. Si contano solo se il sito ha la riga del contatore (sotto).'
      : 'Per contare le visite scrivi prima l\u2019indirizzo del sito nel campo «Sito» della scheda Dati.';
    var r = await sb.rpc('client_visit_months', { p_client: c.id, p_months: 6 });
    if (state.current !== c) return;
    if (r.error) { body.appendChild(el('tr', null, [el('td', { colspan: '5', class: 'adm-error', text: /client_visit_months/.test(r.error.message) ? 'Manca la migrazione del database «promemoria_visite_clienti».' : errText(r.error) })])); return; }
    var rows = (r.data || []).slice().reverse();
    rows.forEach(function (m) {
      body.appendChild(el('tr', null, [el('td', { text: capFirst(dfMonth.format(dayDate(m.month))) }), el('td', { text: String(m.visitors) }),
        el('td', { text: String(m.views) }), el('td', { text: String(m.chiama) }), el('td', { text: String(m.whatsapp) })]));
    });
    var prev = rows[1];
    if (prev && prev.visitors > 0) {
      var mName = dfMonth.format(dayDate(prev.month)).replace(/\s*\d{4}$/, '');
      var msg = 'Ciao ' + greetName(c) + ', ecco com\u2019è andato il tuo sito a ' + mName + ': ' + prev.visitors + (prev.visitors === 1 ? ' persona l\u2019ha visitato' : ' persone l\u2019hanno visitato') +
        (prev.chiama ? ', ' + prev.chiama + (prev.chiama === 1 ? ' ha premuto' : ' hanno premuto') + ' «Chiama»' : '') +
        (prev.whatsapp ? ', ' + prev.whatsapp + (prev.whatsapp === 1 ? ' ti ha scritto' : ' ti hanno scritto') + ' su WhatsApp dal sito' : '') +
        '. Se vuoi aggiungere qualcosa per il prossimo mese, scrivimi pure.';
      var wa = waLink(c.phone, msg);
      if (wa) acts.appendChild(el('a', { class: 'pill pill--sm pill--solid', href: wa, target: '_blank', rel: 'noopener', text: 'Manda il riepilogo di ' + mName + ' su WhatsApp' }));
      var cp = el('button', { class: 'pill pill--sm', type: 'button', text: 'Copia il riepilogo' });
      cp.addEventListener('click', function () { copyText(msg); });
      acts.appendChild(cp);
    }
  }
  $('#cvCopy').addEventListener('click', function () { copyText($('#cvSnippet').value, 'Riga del contatore copiata'); });

  /* ---------- ticket: ore lavorate, tempi di risposta, lavori da incassare ---------- */
  function ticketMap() { var m = {}; state.tickets.forEach(function (t) { m[t.id] = t; }); return m; }
  function unpaidWork() {
    var tm = ticketMap(), mins = {};
    state.work.forEach(function (w) { mins[w.ticket_id] = (mins[w.ticket_id] || 0) + w.minutes; });
    return Object.keys(mins).map(function (id) { return { t: tm[id], min: mins[id] }; })
      .filter(function (x) { return x.t && x.t.category === 'extra_preventivo' && !x.t.work_paid_at && x.t.status !== 'rifiutato_extra'; })
      .sort(function (a, b) { return String(a.t.created_at).localeCompare(String(b.t.created_at)); });
  }
  // «Segna pagato»: l'importo lo calcola il database dalle ore del registro
  function payControls(t, cents, after) {
    var m = el('select', { class: 'adm-input adm-input--auto adm-input--sm', 'aria-label': 'Come ha pagato' }, [
      el('option', { value: 'bonifico', text: 'Bonifico' }), el('option', { value: 'stripe', text: 'Carta (Stripe)' }), el('option', { value: 'contanti', text: 'Contanti' })]);
    var d = el('input', { class: 'adm-input adm-input--auto adm-input--sm', type: 'date', value: todayIso(), 'aria-label': 'Pagato il' });
    var b = el('button', { class: 'pill pill--sm pill--solid', type: 'button', text: 'Segna pagato ' + euro(cents / 100) });
    b.addEventListener('click', async function () {
      if (!confirm('Segnare pagato «' + t.title + '»: ' + euro(cents / 100) + ' con ' + m.options[m.selectedIndex].text.toLowerCase() +
        ' il ' + fmtDate(d.value || todayIso()) + '?\n\nL\'incasso entra in Fatturato.')) return;
      b.disabled = true;
      var r = await sb.rpc('ticket_work_paid', { p_ticket: t.id, p_method: m.value, p_paid_on: d.value || null });
      b.disabled = false;
      if (r.error) { toast(errText(r.error), true); return; }
      toast('Pagato: ' + euro(r.data.amount_cents / 100) + ', lo trovi in Fatturato');
      await refreshAll();
      if (after) after();
    });
    return el('span', { class: 'adm-work__pay' }, [m, d, b]);
  }
  async function renderWorkSummary() {
    var body = $('#workBody'); if (!body) return;
    var st = await getSettings(), rate = Number(st.hourly_rate) || 20, today = todayIso();
    var ym = state.workMonth || (state.workMonth = today.slice(0, 7)), first = ym + '-01', last = monthLast(ym);
    $('#workMonth').textContent = 'Ore lavorate · ' + capFirst(dfMonth.format(dayDate(first)));
    var tm = ticketMap();
    var catOf = function (w) { var t = tm[w.ticket_id]; return t ? t.category : 'bug_assistenza'; };
    var sumCat = function (list) {
      var o = { tot: 0 }; WORK_CAT.forEach(function (k) { o[k.key] = 0; });
      list.forEach(function (w) { o[catOf(w)] += w.minutes; o.tot += w.minutes; });
      return o;
    };
    var inM = state.work.filter(function (w) { return w.worked_on >= first && w.worked_on <= last; }), mt = sumCat(inM);
    body.textContent = '';
    if (!state.extrasReady) body.appendChild(el('p', { class: 'adm-error', text: 'Manca la migrazione del database «gestionale_completo»: lavori pagati e scadenze non funzionano.' }));

    // riquadri del mese
    var weeksN = Math.max(1, (daysBetween(first, last) + 1) / 7);
    var big = el('div', { class: 'adm-tax__stats adm-tax__stats--4' });
    big.appendChild(el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Ore nel mese' }), el('span', { class: 'adm-stat__n', text: fmtMin(mt.tot) }),
      el('span', { class: 'adm-hint', text: 'circa ' + fmtMin(Math.round(mt.tot / weeksN)) + ' a settimana' })]));
    WORK_CAT.forEach(function (k) {
      big.appendChild(el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: k.label }), el('span', { class: 'adm-stat__n', text: fmtMin(mt[k.key]) }),
        el('span', { class: 'adm-hint', text: k.key === 'extra_preventivo' ? '≈ ' + euro(mt[k.key] / 60 * rate) + ' a ' + euro(rate) + '/ora'
          : k.key === 'modifica_inclusa' ? 'comprese nel canone' : 'problemi e aiuto' })]));
    });
    body.appendChild(big);

    // settimana per settimana (lunedì–domenica)
    var tb = el('tbody');
    var dfShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    for (var ws = addDays(first, -((dayDate(first).getUTCDay() + 6) % 7)); ws <= last; ws = addDays(ws, 7)) {
      var we = addDays(ws, 6);
      var wt = sumCat(state.work.filter(function (w) { return w.worked_on >= ws && w.worked_on <= we; }));
      tb.appendChild(el('tr', null, [el('td', { text: dfShort.format(dayDate(ws)) + ' – ' + dfShort.format(dayDate(we)) })]
        .concat(WORK_CAT.map(function (k) { return el('td', { class: 'adm-rev__eur', text: wt[k.key] ? fmtMin(wt[k.key]) : '–' }); }))
        .concat([el('td', { class: 'adm-rev__eur' }, [el('strong', { text: wt.tot ? fmtMin(wt.tot) : '–' })])])));
    }
    body.appendChild(el('div', { class: 'adm-table-wrap' }, [el('table', { class: 'adm-table adm-work-sum__weeks' }, [
      el('thead', null, [el('tr', null, [el('th', { scope: 'col', text: 'Settimana' })]
        .concat(WORK_CAT.map(function (k) { return el('th', { scope: 'col', class: 'adm-rev__eur', text: k.label }); }))
        .concat([el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Totale' })]))]),
      tb
    ])]));

    // tempi: ticket arrivati e chiusi nel mese, giorni medi per chiuderli, chi aspetta da più di 3 giorni
    var inMonth = function (v) { var k = v ? dayKey.format(new Date(v)) : ''; return k >= first && k <= last; };
    var came = state.tickets.filter(function (t) { return inMonth(t.created_at); });
    var closed = state.tickets.filter(function (t) { return t.closed_at && inMonth(t.closed_at); });
    var avgs = WORK_CAT.map(function (k) {
      var l = closed.filter(function (t) { return t.category === k.key; });
      if (!l.length) return null;
      var d = l.reduce(function (s, t) { return s + (new Date(t.closed_at) - new Date(t.created_at)) / 86400000; }, 0) / l.length;
      return k.label.toLowerCase() + ' ' + fmtDays(Math.round(d * 10) / 10);
    }).filter(Boolean);
    var nowMs = Date.now();
    var waiting = state.tickets.filter(function (t) { return (t.status === 'aperto' || t.status === 'in_lavorazione') && nowMs - new Date(t.created_at) > 3 * 86400000; })
      .sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
    var times = el('div', { class: 'adm-work-sum__times' }, [
      el('p', null, [el('strong', { text: 'Tempi di risposta · ' }), came.length + (came.length === 1 ? ' ticket arrivato' : ' ticket arrivati') + ', ' + closed.length + ' chiusi nel mese.' +
        (avgs.length ? ' In media per chiuderli: ' + avgs.join(', ') + '.' : '')])
    ]);
    if (waiting.length) {
      var wl = el('ul', { class: 'adm-late' });
      waiting.slice(0, 8).forEach(function (t) {
        var c = clientById(t.client_id);
        var name = el('button', { class: 'adm-link', type: 'button', text: c ? c.business_name : '–' });
        if (c) name.addEventListener('click', function () { openClient(c.id, 'tickets'); });
        wl.appendChild(el('li', null, [name, ' ', el('span', { text: t.title }), ' ', badge('aspetta da ' + fmtDays(Math.floor((nowMs - new Date(t.created_at)) / 86400000)), 'warn')]));
      });
      times.appendChild(el('p', { class: 'adm-goal__ko', text: waiting.length + (waiting.length === 1 ? ' ticket aspetta' : ' ticket aspettano') + ' da più di 3 giorni:' }));
      times.appendChild(wl);
    } else times.appendChild(el('p', { class: 'adm-goal__ok', text: 'Nessun ticket aperto da più di 3 giorni.' }));
    body.appendChild(times);

    // lavori a pagamento finiti o in corso, non ancora incassati
    var due = unpaidWork(), dueCents = due.reduce(function (s, x) { return s + Math.round(billableMin(x.min) * rate / 60 * 100); }, 0);
    var box = el('div', { class: 'adm-work-sum__due' }, [el('h3', { class: 'adm-h3', text: 'Lavori a ore da incassare: ' + euro(dueCents / 100) }),
      el('p', { class: 'adm-hint', text: due.length ? due.length + (due.length === 1 ? ' lavoro' : ' lavori') + ' «Extra» con ore nel registro e non ancora pagati. Quando il cliente paga, scegli come e premi «Segna pagato»: l\'incasso entra in Fatturato.'
        : 'Tutti i lavori a ore sono stati pagati.' })]);
    if (due.length) {
      var dtb = el('tbody');
      due.slice(0, 20).forEach(function (x) {
        var c = clientById(x.t.client_id), cents = Math.round(billableMin(x.min) * rate / 60 * 100);
        var name = el('button', { class: 'adm-link', type: 'button', text: c ? c.business_name : '–' });
        if (c) name.addEventListener('click', function () { openClient(c.id, 'tickets'); });
        dtb.appendChild(el('tr', null, [el('td', null, [name]), el('td', null, [el('span', { text: x.t.title }), el('span', { class: 'adm-sub-line', text: LABEL.status[x.t.status] })]),
          el('td', { class: 'adm-rev__eur', text: fmtMin(billableMin(x.min)) }), el('td', null, [payControls(x.t, cents)])]));
      });
      box.appendChild(el('div', { class: 'adm-table-wrap' }, [el('table', { class: 'adm-table' }, [
        el('thead', null, [el('tr', null, [el('th', { scope: 'col', text: 'Cliente' }), el('th', { scope: 'col', text: 'Lavoro' }),
          el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Ore' }), el('th', { scope: 'col', text: 'Pagamento' })])]), dtb])]));
      if (due.length > 20) box.appendChild(el('p', { class: 'adm-hint', text: 'e altri ' + (due.length - 20) + ': li trovi nella scheda Ticket di ogni cliente.' }));
    }
    body.appendChild(box);
  }
  function workMove(n) { state.workMonth = plusMonthsDay((state.workMonth || todayIso().slice(0, 7)) + '-01', n).slice(0, 7); renderWorkSummary(); }
  $('#workPrev').addEventListener('click', function () { workMove(-1); });
  $('#workNext').addEventListener('click', function () { workMove(1); });
  $('#workToday').addEventListener('click', function () { state.workMonth = todayIso().slice(0, 7); renderWorkSummary(); });
  NoiflaCal.picker({ anchor: $('#workMonth'), get: function () { return state.workMonth || todayIso().slice(0, 7); }, pick: function (ym) { state.workMonth = ym; renderWorkSummary(); } });

  /* ---------- fatturato: forfettario e soldi da mettere da parte ---------- */
  // Partita IVA da gennaio 2027: imposta al 5% per i primi 5 anni (2027–2031), poi 15%.
  // Contributi Gestione Separata 26,07% sul reddito (67% degli incassi); l'imposta si calcola tolti i contributi.
  var PIVA_YEAR = 2027, FORF_LIMIT = 85000, FORF_EXIT = 100000, FORF_COEFF = 0.67, INPS_GS = 0.2607;
  function taxOf(inc, y) {
    var rate = y - PIVA_YEAR < 5 ? 0.05 : 0.15, red = inc * FORF_COEFF, inps = red * INPS_GS, tax = Math.max(0, red - inps) * rate;
    return { rate: rate, inps: inps, tax: tax, tot: inps + tax, pct: FORF_COEFF * (INPS_GS + (1 - INPS_GS) * rate) };
  }
  function renderRevTax() {
    var box = $('#revTax'); if (!box) return;
    var ym = state.rev.month, y = ym.slice(0, 4), today = todayIso();
    var payY = state.rev.list.filter(function (p) { return p.day.slice(0, 4) === y; });
    var payM = payY.filter(function (p) { return p.day.slice(0, 7) === ym; });
    var inc = sumBy(payY).total / 100, incM = sumBy(payM).total / 100, tx = taxOf(inc, +y);
    var monthName = dfMonth.format(dayDate(ym + '-01'));
    var dl = function (label, list, name) { var b = el('button', { class: 'pill pill--sm', type: 'button', text: label }); b.addEventListener('click', function () { exportPayments(list, name); }); return b; };
    box.textContent = '';
    box.appendChild(el('div', { class: 'adm-tax__head' }, [
      el('h2', { class: 'adm-h2', text: 'Tasse e forfettario · ' + y }),
      el('div', { class: 'adm-actions' }, [dl('Scarica incassi ' + y, payY, 'incassi-noifla-' + y + '.csv'), dl('Scarica ' + monthName, payM, 'incassi-noifla-' + ym + '.csv')])
    ]));
    // limite del forfettario
    var pct = Math.min(100, Math.round(inc / FORF_LIMIT * 100));
    var fill = el('span', { class: 'adm-goal__fill' + (inc > FORF_LIMIT ? ' is-bad' : inc >= 75000 ? '' : ' is-ok') });
    fill.style.width = pct + '%';   // via CSSOM: la CSP non permette attributi style
    // anno in cui si esce dal forfettario: l'anno dopo il primo sopra 85.000 €, o lo stesso anno sopra 100.000 €
    var outFrom = null;
    for (var yy = PIVA_YEAR; yy < +y && !outFrom; yy++) {
      var incY = sumBy(state.rev.list.filter(function (p) { return p.day.slice(0, 4) === String(yy); })).total / 100;
      if (incY > FORF_EXIT) outFrom = yy; else if (incY > FORF_LIMIT) outFrom = yy + 1;
    }
    if (outFrom && outFrom > +y) outFrom = null;
    var verdict = outFrom
      ? ['adm-goal__bad', 'Dal ' + outFrom + ' sei fuori dal forfettario: IVA sulle fatture, IRPEF a scaglioni e spese deducibili. Le cifre qui sotto sono solo un riferimento con le regole del forfettario: i conti veri li fa il commercialista.']
      : inc > FORF_EXIT
      ? ['adm-goal__bad', 'Hai superato 100.000 €: esci dal forfettario già nel ' + y + ', dalla fattura che supera il limite si applica l’IVA. Senti subito il commercialista.']
      : inc > FORF_LIMIT ? ['adm-goal__bad', 'Hai superato 85.000 €: dal ' + (+y + 1) + ' esci dal forfettario (IVA sulle fatture e tasse a scaglioni). Organizzati con il commercialista prima di gennaio.']
      : inc >= 75000 ? ['adm-goal__ko', 'Sei vicino al limite: mancano ' + euro(FORF_LIMIT - inc) + '. Parlane con il commercialista prima di superarlo.']
      : ['adm-goal__ok', 'Sei nel forfettario: mancano ' + euro(FORF_LIMIT - inc) + ' al limite di 85.000 €.'];
    var lines = [el('p', null, [el('strong', { text: 'Incassato nel ' + y + ': ' + euro(inc) }), ' su 85.000 € (' + Math.round(inc / FORF_LIMIT * 100) + '%)']),
      el('div', { class: 'adm-goal__bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Limite del forfettario al ' + pct + '%' }, [fill]),
      el('p', { class: verdict[0], text: verdict[1] })];
    if (y === today.slice(0, 4)) {
      var elapsed = (+today.slice(5, 7) - 1) + (+today.slice(8, 10)) / 31;
      if (elapsed >= 1) {
        var proj = inc / elapsed * 12;
        lines.push(el('p', { class: 'adm-hint', text: 'Al ritmo di quest’anno arrivi a circa ' + euro(proj >= 1000 ? Math.round(proj / 100) * 100 : Math.round(proj)) + ' a fine anno' + (proj > FORF_LIMIT && inc <= FORF_LIMIT ? ': supereresti il limite.' : '.') }));
      }
    }
    box.appendChild(el('div', { class: 'adm-goal__status' }, lines));
    // da mettere da parte
    box.appendChild(el('div', { class: 'adm-tax__stats' }, [
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Da mettere da parte per il ' + y }), el('span', { class: 'adm-stat__n', text: euro(tx.tot) }),
        el('span', { class: 'adm-hint', text: 'Contributi INPS ' + euro(tx.inps) + ' + imposta ' + Math.round(tx.rate * 100) + '% ' + euro(tx.tax) + ' (' + (Math.round(tx.pct * 1000) / 10).toLocaleString('it-IT') + '% degli incassi)' })]),
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Da mettere da parte di ' + monthName }), el('span', { class: 'adm-stat__n', text: euro(incM * tx.pct) }),
        el('span', { class: 'adm-hint', text: 'su ' + euro(incM) + ' incassati nel mese' })]),
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Ti resta nel ' + y }), el('span', { class: 'adm-stat__n', text: euro(inc - tx.tot) }),
        el('span', { class: 'adm-hint', text: 'circa ' + euro((inc - tx.tot) / 12) + ' al mese, prima delle spese' })])
    ]));
    box.appendChild(el('p', { class: 'adm-hint', text: 'Stima per il regime forfettario: contributi Gestione Separata 26,07% sul 67% degli incassi, imposta 5% per i primi 5 anni (fino al ' + (PIVA_YEAR + 4) + ') poi 15%. ' +
      (+y < PIVA_YEAR ? 'La partita IVA parte a gennaio ' + PIVA_YEAR + ': per il ' + y + ' i conti sono solo una prova. ' : '') +
      'Non conta acconti e saldo: nei primi anni, a giugno e novembre, paghi anche gli acconti dell’anno dopo, quindi tieni da parte un po’ di più. Il file scaricato si apre con Excel: è quello da dare al commercialista.' }));
  }

  /* ---------- fatturato: entrate fisse, disdette e motivi ---------- */
  async function renderRevHealth() {
    var box = $('#revHealth'); if (!box) return;
    var st = await getSettings(), ym = state.rev.month, y = ym.slice(0, 4), end = monthLast(ym);
    var all = revAll();
    var activeAt = function (day) { return all.filter(function (x) { return x.c.contract_start_date <= day && (!x.until || x.until > day); }); };
    var pkgPrice = function (c) {
      var red = !!c.loyalty_rate_applied_at, full = c.plan === 'piano_completo';
      return Number(full ? (red ? st.package_price_completo_ridotto : st.package_price_completo) : (red ? st.package_price_base_ridotto : st.package_price_base)) || 0;
    };
    // pacchetto annuale: conta un dodicesimo del prezzo al mese
    var monthly = function (c) { return c.payment_method === 'bonifico' ? pkgPrice(c) / 12 : Number(c.monthly_rate) || 0; };
    var act = activeAt(end), mrr = act.reduce(function (s, x) { return s + monthly(x.c); }, 0);
    var from = plusMonthsDay(ym + '-01', -11), before = addDays(from, -1);   // ultimi 12 mesi, mese scelto compreso
    var gone = all.filter(function (x) { return x.until && x.until >= from && x.until <= end; }).length;
    var news = all.filter(function (x) { return x.c.contract_start_date >= from && x.c.contract_start_date <= end; }).length;
    var start = activeAt(before).length, base = (start + act.length) / 2;
    var churnY = base > 0 ? Math.min(0.99, gone / base) : 0, churnM = churnY > 0 ? 1 - Math.pow(1 - churnY, 1 / 12) : 0;
    var avg = act.length ? mrr / act.length : 0, life = churnM > 0 ? Math.min(240, 1 / churnM) : 240;
    var monthName = dfMonth.format(dayDate(ym + '-01')), net = news - gone;
    box.textContent = '';
    box.appendChild(el('h2', { class: 'adm-h2', text: 'Entrate fisse e disdette · fine ' + monthName }));
    box.appendChild(el('div', { class: 'adm-tax__stats adm-tax__stats--4' }, [
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Entrate fisse al mese' }), el('span', { class: 'adm-stat__n', text: euro(mrr) }),
        el('span', { class: 'adm-hint', text: act.length + ' clienti paganti · in media ' + euro(avg) + ' a cliente' })]),
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Disdette in 12 mesi' }), el('span', { class: 'adm-stat__n', text: String(gone) }),
        el('span', { class: 'adm-hint', text: (Math.round(churnY * 1000) / 10).toLocaleString('it-IT') + '% dei clienti in un anno' })]),
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Crescita in 12 mesi' }), el('span', { class: 'adm-stat__n', text: (net > 0 ? '+' : '') + net }),
        el('span', { class: 'adm-hint', text: news + ' nuovi, ' + gone + ' disdette' })]),
      el('div', { class: 'adm-stat' }, [el('span', { class: 'adm-stat__l', text: 'Quanto vale un cliente' }), el('span', { class: 'adm-stat__n', text: avg ? euro(Math.round(avg * life)) : '–' }),
        el('span', { class: 'adm-hint', text: life >= 240 ? 'con queste disdette resta più di 20 anni' : 'resta in media circa ' + (Math.round(life / 12 * 10) / 10).toLocaleString('it-IT') + ' anni' })])
    ]));
    // motivi delle disdette, nell'anno e dall'inizio
    var reasons = function (filter) {
      var o = {}, n = 0;
      Object.keys(state.cancel).forEach(function (id) { var k = state.cancel[id]; if (filter(k)) { o[k.reason] = (o[k.reason] || 0) + 1; n++; } });
      return { by: o, n: n };
    };
    var ry = reasons(function (k) { return k.cancelled_on.slice(0, 4) === y; }), ra = reasons(function () { return true; });
    var noReason = all.filter(function (x) { return x.c.subscription_status === 'scaduto' && !state.cancel[x.c.id]; }).length;
    var wrap = el('div', { class: 'adm-health__why' }, [el('h3', { class: 'adm-h3', text: 'Perché disdicono' })]);
    if (!state.extrasReady) wrap.appendChild(el('p', { class: 'adm-error', text: 'Manca la migrazione del database «gestionale_completo».' }));
    else if (!ra.n) wrap.appendChild(el('p', { class: 'adm-muted', text: 'Nessun motivo segnato. Quando segni una disdetta scegli il motivo: qui vedrai perché perdi clienti.' }));
    else {
      var tb = el('tbody');
      Object.keys(REASON).filter(function (k) { return ra.by[k]; }).sort(function (a, b) { return ra.by[b] - ra.by[a]; }).forEach(function (k) {
        var share = Math.round(ra.by[k] / ra.n * 100), bar = el('span', { class: 'adm-health__fill' });
        bar.style.width = share + '%';
        tb.appendChild(el('tr', null, [el('td', { text: REASON[k] }), el('td', { class: 'adm-rev__eur', text: String(ry.by[k] || 0) }),
          el('td', { class: 'adm-rev__eur', text: String(ra.by[k]) }),
          el('td', { class: 'adm-health__barcell' }, [el('span', { class: 'adm-health__bar' }, [bar]), el('span', { class: 'adm-muted', text: share + '%' })])]));
      });
      wrap.appendChild(el('div', { class: 'adm-table-wrap' }, [el('table', { class: 'adm-table' }, [
        el('thead', null, [el('tr', null, [el('th', { scope: 'col', text: 'Motivo' }), el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Nel ' + y }),
          el('th', { scope: 'col', class: 'adm-rev__eur', text: 'Dall’inizio' }), el('th', { scope: 'col', text: 'Peso' })])]), tb])]));
      if (noReason) wrap.appendChild(el('p', { class: 'adm-hint', text: noReason + (noReason === 1 ? ' disdetta' : ' disdette') + ' senza motivo segnato.' }));
    }
    box.appendChild(wrap);
    box.appendChild(el('p', { class: 'adm-hint', text: 'Entrate fisse: canoni dei clienti paganti a fine mese, con le tariffe di oggi; il pacchetto annuale conta 1/12 del prezzo al mese. ' +
      'Disdette in 12 mesi: clienti il cui ultimo periodo pagato è finito nei 12 mesi fino a ' + monthName + ', sui clienti medi del periodo. Quanto vale un cliente: canone medio per i mesi che in media resta.' }));
  }

  /* ---------- visite del sito (contatore anonimo, funzione «track») ---------- */
  var VIS_PAGES = { '/': 'Home', '/pacchetto-annuale': 'Pacchetto annuale', '/porta-un-amico': 'Porta un amico', '/pagamento': 'Pagamento',
    '/privacy-policy': 'Privacy policy', '/cookie-policy': 'Cookie policy' };
  var VIS_DEVICES = { telefono: 'Telefono', tablet: 'Tablet', computer: 'Computer' };
  var visDays = 7;
  var visNum = new Intl.NumberFormat('it-IT');
  var visDayFmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  var visMonthFmt = new Intl.DateTimeFormat('it-IT', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  function visChange(now, before) {
    if (!before) return now ? 'prima: 0' : '';
    var d = Math.round((now - before) / before * 100);
    return (d > 0 ? '+' : '') + d + '% rispetto a prima';
  }
  function visList(box, title, rows, labelOf, unit) {
    box.textContent = '';
    box.appendChild(el('h2', { class: 'adm-h2', text: title }));
    if (!rows.length) { box.appendChild(el('p', { class: 'adm-muted', text: 'Ancora niente in questo periodo.' })); return; }
    var max = rows.reduce(function (m, r) { return Math.max(m, r.n); }, 0) || 1;
    var ul = el('ul', { class: 'adm-vis__list' });
    rows.forEach(function (r) {
      var fill = el('span', { class: 'adm-vis__fill' }); fill.style.width = Math.max(3, r.n / max * 100) + '%';
      ul.appendChild(el('li', null, [
        el('span', { class: 'adm-vis__name', text: labelOf(r.key) }),
        el('strong', { text: visNum.format(r.n) }),
        el('span', { class: 'adm-vis__bar', 'aria-hidden': 'true' }, [fill])
      ]));
    });
    box.appendChild(ul);
    if (unit) box.appendChild(el('p', { class: 'adm-hint', text: unit }));
  }
  async function renderVisits() {
    var to = todayIso(), from = addDays(to, -(visDays - 1)), bucket = visDays > 90 ? 'month' : 'day';
    if (bucket === 'month') from = from.slice(0, 7) + '-01';
    $$('#visPeriods [data-days]').forEach(function (b) { var on = +b.dataset.days === visDays; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
    var stats = $('#visStats');
    var r = await sb.rpc('site_stats', { p_from: from, p_to: to, p_bucket: bucket });
    if (r.error) { stats.textContent = ''; stats.appendChild(el('p', { class: 'adm-muted', text: 'Non riesco a leggere le visite: ' + r.error.message })); return; }
    var s = r.data, p = s.prev || {};
    var perVisitor = s.visitors ? s.views / s.visitors : 0;
    var cards = [
      { n: s.visitors, l: visDays === 1 ? 'visitatori oggi' : 'visitatori', sub: visChange(s.visitors, p.visitors) },
      { n: s.views, l: 'pagine viste', sub: s.visitors ? perVisitor.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' per visitatore' : '' },
      { n: s.preventivo, l: 'preventivi aperti', sub: s.richiesta + (s.richiesta === 1 ? ' richiesta inviata' : ' richieste inviate') },
      { n: s.whatsapp, l: 'clic su WhatsApp', sub: s.visitors ? Math.round((s.richiesta + s.whatsapp) / s.visitors * 100) + '% dei visitatori ti contatta' : '' }
    ];
    stats.textContent = '';
    cards.forEach(function (c) {
      stats.appendChild(el('div', { class: 'adm-stat' }, [
        el('span', { class: 'adm-stat__n', text: visNum.format(c.n || 0) }),
        el('span', { class: 'adm-stat__l', text: c.l }),
        c.sub ? el('span', { class: 'adm-vis__sub', text: c.sub }) : null
      ]));
    });

    // grafico: visitatori per giorno (o per mese sui 12 mesi)
    var chart = $('#visChart'); chart.textContent = '';
    chart.appendChild(el('h2', { class: 'adm-h2', text: bucket === 'month' ? 'Visitatori per mese' : 'Visitatori per giorno' }));
    var series = s.series || [], max = series.reduce(function (m, x) { return Math.max(m, x.visitors); }, 0);
    if (!max) chart.appendChild(el('p', { class: 'adm-muted', text: 'Ancora nessuna visita in questo periodo.' }));
    else {
      var bars = el('div', { class: 'adm-vis__bars', role: 'img', 'aria-label': 'Visitatori ' + (bucket === 'month' ? 'per mese' : 'per giorno') });
      var every = Math.ceil(series.length / (innerWidth < 600 ? 5 : 10));
      series.forEach(function (x, i) {
        var label = bucket === 'month' ? visMonthFmt.format(dayDate(x.b)) : visDayFmt.format(dayDate(x.b));
        var col = el('div', { class: 'adm-vis__col', title: label + ': ' + x.visitors + ' visitatori, ' + x.views + ' pagine viste' });
        var bar = el('span', { class: 'adm-vis__barv' }); bar.style.height = 'calc((100% - 46px) * ' + (x.visitors / max).toFixed(4) + ')';   // 46px: numero e data
        col.appendChild(el('span', { class: 'adm-vis__val', text: x.visitors ? String(x.visitors) : '' }));
        col.appendChild(bar);
        var tick = el('span', { class: 'adm-vis__tick', text: (i % every === 0 || i === series.length - 1) ? label : '' });
        if (i === 0) tick.style.alignSelf = 'flex-start';                       // la prima e l'ultima data restano dentro il riquadro
        else if (i === series.length - 1) tick.style.alignSelf = 'flex-end';
        col.appendChild(tick);
        bars.appendChild(col);
      });
      chart.appendChild(bars);
    }

    visList($('#visPages'), 'Pagine più viste', (s.pages || []).map(function (x) { return { key: x.path, n: x.views }; }),
      function (k) { return VIS_PAGES[k] || k; }, 'Pagine viste nel periodo.');
    visList($('#visSources'), 'Da dove arrivano', (s.sources || []).map(function (x) { return { key: x.source, n: x.visitors }; }),
      function (k) { return k === 'Diretto' ? 'Diretto o da un’app' : k; }, 'Visitatori entrati da fuori.');
    visList($('#visDevices'), 'Dispositivi', (s.devices || []).map(function (x) { return { key: x.device, n: x.visitors }; }),
      function (k) { return VIS_DEVICES[k] || k; }, 'Visitatori.');
  }
  $$('#visPeriods [data-days]').forEach(function (b) {
    b.addEventListener('click', function () { visDays = +b.dataset.days; renderVisits(); });
  });
  $('#visReload').addEventListener('click', function () { renderVisits(); });

  /* ---------- schede principali ---------- */
  function showView(v) {
    state.view = v;
    $$('.adm-tabs [data-view]').forEach(function (x) { var on = x.dataset.view === v; x.classList.toggle('is-active', on); x.setAttribute('aria-selected', String(on)); });
    $('#paneClients').hidden = v !== 'clients';
    $('#paneTickets').hidden = v !== 'tickets';
    $('#paneRevenue').hidden = v !== 'revenue';
    $('#paneVisits').hidden = v !== 'visits';
    if (v === 'revenue') renderRevenue();
    if (v === 'visits') renderVisits();
    markStats();
  }
  $$('.adm-tabs [data-view]').forEach(function (b) {
    b.addEventListener('click', function () { showView(b.dataset.view); });
  });

  /* ---------- scheda cliente ---------- */
  function getDrawer() { return drawer || (drawer = bootstrap.Offcanvas.getOrCreateInstance($('#clientDrawer'))); }
  function setSub(name) {
    $$('.adm-subtabs [data-sub]').forEach(function (b) { var on = b.dataset.sub === name; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on)); });
    $$('#clientDrawer .adm-sub').forEach(function (p) { p.hidden = p.dataset.pane !== name; });
  }
  $$('.adm-subtabs [data-sub]').forEach(function (b) {
    b.addEventListener('click', function () {
      setSub(b.dataset.sub);
      if (b.dataset.sub === 'tickets' && state.current) loadClientTickets();   // stime approvate e ore sempre aggiornate
      if (b.dataset.sub === 'visits' && state.current) loadClientVisits();
    });
  });

  function fillForm(c) {
    var f = $('#clientForm');
    ['business_name', 'contact_name', 'phone', 'email', 'site_url', 'address', 'plan', 'monthly_rate', 'contract_start_date',
      'paid_months_count', 'subscription_status', 'billing_anchor', 'covered_periods',
      'payment_method', 'stripe_customer_id', 'stripe_subscription_id'].forEach(function (k) {
      var v = c ? c[k] : null;
      if (!c && k === 'plan') v = 'piano_completo';
      if (!c && k === 'payment_method') v = 'stripe';
      if (!c && k === 'subscription_status') v = 'attivo';
      if (!c && (k === 'paid_months_count' || k === 'covered_periods')) v = 0;
      if (c && k === 'payment_method') v = methodValue(c);
      f.elements[k].value = v == null ? '' : v;
    });
    $('#fPlan').dataset.prev = f.elements.plan.value;   // per aggiornare la tariffa quando cambia il piano
    $('#fAddrHint').textContent = c && c.address ? (c.lat != null ? 'Sulla mappa della ricerca clienti ✓' : 'Posizione non trovata: scrivi via, numero e città e salva di nuovo.')
      : 'Serve per vedere il cliente sulla mappa e nel giro di visite della ricerca clienti.';
    $('#fRef').value = (c && c.payment_ref) || '';
    $('#fUntil').value = c && c.paid_until ? fmtDate(c.paid_until) : '';
    f.elements.referrer_code.value = (c && c.referred_by_code) || '';
    $('#fOwnCode').value = (c && c.referral_code) || '';
    var hint = $('#referrerHint');
    hint.hidden = !(c && c.referred_by_name);
    hint.textContent = c && c.referred_by_name ? 'Presentato da ' + c.referred_by_name + '. Al suo primo canone ricevono un mese gratis a testa.' : '';
    clientError('');
    $('#tokenBox').hidden = true;
    $('#tokenBtn').hidden = !c;
    showMethodFields();
    renderCheckoutBox();
    $('#tokenBtn').textContent = c && c.ticket_token_created_at ? 'Rigenera link ticket' : 'Genera link ticket';
    $('#cancelClientBtn').hidden = !c;
    $('#cancelClientBtn').textContent = c && c.subscription_status === 'scaduto' ? 'Riattiva cliente' : 'Segna disdetta';
    renderCancelInfo(c);
  }
  // campi e pulsanti del metodo scelto nel menu (anche prima di salvare)
  function showMethodFields() {
    var c = state.current, m = $('#fMethod').value.split(':')[0], stripe = m === 'stripe';
    $$('#clientForm .m-stripe').forEach(function (x) { x.hidden = !stripe; });
    $$('#clientForm .m-bank').forEach(function (x) { x.hidden = m !== 'bonifico'; });
    $('#fGiftHint').hidden = m !== 'regalo';
    var cash = $('#fMethod').value === 'bonifico:contanti';
    $('#fCashHint').hidden = !cash;
    var saved = c && (c.payment_method || '') === m;   // i pulsanti valgono per il metodo già salvato
    $('#checkoutBtn').hidden = !(c && stripe && saved);
    $('#invoiceLinkBtn').hidden = !(c && stripe && saved && c.stripe_customer_id && (c.stripe_failed_open || c.subscription_status === 'in_rinnovo'));
    $('#transferMsgBtn').hidden = !(c && m === 'bonifico' && saved && !cash);
  }
  // cambio di piano: la tariffa segue il piano (piena o ridotta dei 36 mesi); una tariffa
  // personalizzata o il regalo restano come sono
  $('#fPlan').addEventListener('change', async function () {
    var plan = $('#fPlan'), rate = $('#fRate'), prev = plan.dataset.prev, next = plan.value;
    plan.dataset.prev = next;
    if (!prev || prev === next || $('#fMethod').value === 'regalo') return;
    var typed = rate.value;   // letta subito: se nel frattempo la cambi a mano, non la tocco
    var s = await getSettings();
    if (rate.value !== typed || plan.value !== next) return;
    var key = function (p) { return p === 'piano_completo' ? 'completo' : 'base'; };
    var cur = typed === '' ? null : Number(typed);
    if (cur === null || cur === Number(s['rate_' + key(prev)])) rate.value = s['rate_' + key(next)];
    else if (cur === Number(s['loyalty_rate_' + key(prev)])) rate.value = s['loyalty_rate_' + key(next)];
    else return;
    toast('Tariffa aggiornata al nuovo piano: ' + euro(Number(rate.value)) + ' (salva per confermare)');
  });
  $('#fMethod').addEventListener('change', function () {
    if ($('#fMethod').value === 'regalo') $('#clientForm').elements.monthly_rate.value = '0';   // regalo: nessun canone
    showMethodFields();
  });
  function checkoutOpen(c) { return !!(c && c.checkout_url && c.checkout_expires_at && new Date(c.checkout_expires_at) > new Date()); }

  function renderDrawerHead() {
    var c = state.current;
    $('#drawerTitle').textContent = c ? c.business_name : 'Nuovo cliente';
    var b = $('#drawerBadges'); b.textContent = '';
    var box = $('#loyaltyBox'); box.hidden = true; box.textContent = '';
    if (state.lateAlert) { state.lateAlert.remove(); state.lateAlert = null; }
    if (state.restyleAlert) { state.restyleAlert.remove(); state.restyleAlert = null; }
    $$('.adm-subtabs [data-sub]').forEach(function (x) { x.disabled = !c && x.dataset.sub !== 'data'; });
    if (!c) return;
    b.appendChild(badge(LABEL.plan[c.plan] + ' · ' + euro(c.monthly_rate), 'info'));
    b.appendChild(badge(LABEL.sub[c.subscription_status], TONE.sub[c.subscription_status]));
    b.appendChild(badge(methodName(c), noMethod(c) ? 'warn' : isGift(c) ? 'ok' : isStripe(c) ? 'info' : 'muted'));
    if (!noMethod(c) && !isGift(c)) b.appendChild(c.paid_until ? badge('Coperto fino al ' + fmtDate(c.paid_until), 'muted')
      : badge(checkoutOpen(c) ? 'Link di pagamento inviato' : isStripe(c) ? 'Nessun pagamento Stripe' : isCash(c) ? 'Nessun pagamento registrato' : 'Nessun bonifico registrato', checkoutOpen(c) ? 'warn' : 'muted'));
    if (isStripe(c) && c.stripe_failed_open && LATE.indexOf(c.bank_stage) < 0) b.appendChild(badge('Ultimo pagamento Stripe non riuscito', 'bad'));
    if (c.bank_stage && c.bank_stage !== 'in_regola') b.appendChild(stageBadge(c));
    b.appendChild(badge(c.paid_months_count + ' mensilità pagate', 'muted'));
    b.appendChild(quotaBadge(c));
    if (c.package_status === 'attivo') b.appendChild(badge('Pacchetto annuale: mese ' + c.package_months_used + ' di ' + c.package_months_total, 'info'));
    if (c.package_status === 'in_attesa') b.appendChild(badge('Pacchetto annuale da pagare', 'warn'));
    if (c.restyling_state === 'disponibile') b.appendChild(badge('Restyling incluso da fare', 'warn-strong'));
    if (c.restyling_state === 'fatto') b.appendChild(badge('Restyling fatto il ' + fmtDate(c.restyling_done_at), 'ok'));
    if (c.restyling_state === 'rifiutato') b.appendChild(badge('Restyling rifiutato il ' + fmtDate(c.restyling_declined_at), 'muted'));

    // bonifico in ritardo: cosa fare e messaggio WhatsApp già scritto
    if (LATE.indexOf(c.bank_stage) >= 0) {
      var late = el('div', { class: 'adm-alert' + (c.bank_stage === 'da_sospendere' || c.bank_stage === 'da_chiudere' ? ' adm-alert--strong' : '') });
      late.appendChild(el('p', { text: 'Il canone scaduto il ' + fmtDate(c.next_due_on) + ' non risulta pagato (' + c.days_overdue +
        (c.days_overdue === 1 ? ' giorno' : ' giorni') + '). ' + stageTodo(c) +
        (isStripe(c) ? ' Stripe ha già mandato al cliente l\'email per pagare.' : ' Prima controlla il conto: se è arrivato, segnalo in Pagamenti.') }));
      var who = c.contact_name ? ' ' + c.contact_name.split(' ')[0] : '';
      if (isStripe(c) && (c.bank_stage === 'promemoria' || c.bank_stage === 'secondo_avviso')) {
        var inv = el('button', { class: 'pill', type: 'button', text: 'Link per pagare la fattura su WhatsApp' });
        inv.addEventListener('click', sendInvoiceLink);
        late.appendChild(inv);
      }
      var text = c.bank_stage === 'promemoria'
        ? 'Ciao' + who + ', ti scrivo per il canone del sito di ' + euro(c.monthly_rate) + ' con scadenza ' + fmtDate(c.next_due_on) +
          ': non mi risulta ancora arrivato. Quando puoi, fai il bonifico con causale ' + c.payment_ref + '. Se l\'hai già fatto ignora pure questo messaggio, grazie!'
        : 'Ciao' + who + ', il canone del sito di ' + euro(c.monthly_rate) + ' con scadenza ' + fmtDate(c.next_due_on) + ' non mi risulta ancora pagato. ' +
          'Ti chiedo di fare il bonifico con causale ' + c.payment_ref + ' entro pochi giorni, altrimenti come da contratto devo sospendere il sito. Se ci sono problemi scrivimi, troviamo una soluzione.';
      var wa = isStripe(c) ? null : waLink(c.phone, text);
      if (wa && (c.bank_stage === 'promemoria' || c.bank_stage === 'secondo_avviso')) {
        late.appendChild(el('a', { class: 'pill', href: wa, target: '_blank', rel: 'noopener noreferrer', text: 'Scrivigli su WhatsApp' }));
      }
      box.parentNode.insertBefore(late, box);
      state.lateAlert = late;
    }

    if (c.loyalty_state === 'in_arrivo' || c.loyalty_state === 'da_applicare') {
      box.hidden = false;
      box.classList.toggle('adm-alert--strong', c.loyalty_state === 'da_applicare');
      var msg = c.loyalty_state === 'da_applicare'
        ? 'Ha completato ' + c.paid_months_count + ' mensilità: la tariffa può scendere da ' + euro(c.monthly_rate) + ' a ' + euro(c.loyalty_rate) + '.'
        : (c.months_to_loyalty === 1 ? 'Manca 1 mensilità' : 'Mancano ' + c.months_to_loyalty + ' mensilità') + ' ai 36 mesi: poi la tariffa scende da ' + euro(c.monthly_rate) + ' a ' + euro(c.loyalty_rate) +
          (isStripe(c) ? '. Su Stripe il prezzo cambia da solo quando premi «Applica».' : '. Avvisa il cliente che dovrà cambiare l\'importo del bonifico.');
      box.appendChild(el('p', { text: msg }));
      if (c.loyalty_state === 'da_applicare') {
        var btn = el('button', { class: 'pill pill--solid', type: 'button', text: 'Applica ' + euro(c.loyalty_rate) });
        btn.addEventListener('click', applyLoyalty);
        box.appendChild(btn);
      }
    }

    // restyling incluso dopo 36 mensilità pagate (una volta sola, fuori dalle 3 modifiche al mese)
    if (c.restyling_state === 'in_arrivo' || c.restyling_state === 'disponibile' || c.restyling_state === 'rifiutato') {
      var rs = el('div', { class: 'adm-alert' + (c.restyling_state === 'disponibile' ? ' adm-alert--strong' : '') });
      rs.appendChild(el('p', { text: c.restyling_state === 'disponibile'
        ? 'Ha diritto al restyling incluso: grafica nuova, stessa struttura e stessi contenuti. Non conta nelle modifiche del mese.'
        : c.restyling_state === 'rifiutato'
        ? 'Il cliente ha rifiutato il restyling incluso il ' + fmtDate(c.restyling_declined_at) + '. Se cambia idea, riaprilo: torna disponibile.'
        : (c.months_to_restyling === 1 ? 'Manca 1 mensilità' : 'Mancano ' + c.months_to_restyling + ' mensilità') + ' al restyling incluso.' }));
      if (c.restyling_state === 'disponibile') {
        var row = el('div', { class: 'adm-actions' });
        var rwa = waLink(c.phone, 'Ciao' + (c.contact_name ? ' ' + c.contact_name.split(' ')[0] : '') + ', sono passati 36 mesi insieme: ' +
          'come previsto dal contratto il restyling del sito è incluso. Rinfreschiamo la grafica tenendo pagine e contenuti che hai già. ' +
          'Quando ti va ci sentiamo 10 minuti e ti preparo la bozza. Grazie per la fiducia!');
        if (rwa) row.appendChild(el('a', { class: 'pill', href: rwa, target: '_blank', rel: 'noopener noreferrer', text: 'Scrivigli su WhatsApp' }));
        var done = el('button', { class: 'pill pill--solid', type: 'button', text: 'Segna restyling fatto' });
        done.addEventListener('click', markRestyling);
        row.appendChild(done);
        var no = el('button', { class: 'pill', type: 'button', text: 'Il cliente lo rifiuta' });
        no.addEventListener('click', declineRestyling);
        row.appendChild(no);
        rs.appendChild(row);
      }
      if (c.restyling_state === 'rifiutato') {
        var again = el('button', { class: 'pill', type: 'button', text: 'Ha cambiato idea: riapri' });
        again.addEventListener('click', reopenRestyling);
        rs.appendChild(el('div', { class: 'adm-actions' }, [again]));
      }
      box.parentNode.insertBefore(rs, box.nextSibling);
      state.restyleAlert = rs;
    }
  }

  async function markRestyling() {
    var c = state.current; if (!c) return;
    var note = prompt('Segnare il restyling incluso di ' + c.business_name + ' come fatto?\n\nSi può fare una volta sola. Nota (facoltativa):', '');
    if (note === null) return;
    var d = await sb.rpc('mark_restyling_done', { p_client_id: c.id, p_note: note });
    if (d.error) { toast(errText(d.error), true); return; }
    toast('Restyling segnato come fatto');
    await refreshAll();
    loadNotes();
  }
  async function declineRestyling() {
    var c = state.current; if (!c) return;
    var note = prompt('Segnare che ' + c.business_name + ' non vuole il restyling incluso?\n\nSe cambia idea potrai riaprirlo. Nota (facoltativa):', '');
    if (note === null) return;
    var d = await sb.rpc('mark_restyling_declined', { p_client_id: c.id, p_note: note });
    if (d.error) { toast(errText(d.error), true); return; }
    toast('Restyling segnato come rifiutato');
    await refreshAll();
    loadNotes();
  }
  async function reopenRestyling() {
    var c = state.current; if (!c) return;
    if (!confirm('Riaprire il restyling incluso per ' + c.business_name + '?')) return;
    var d = await sb.rpc('reopen_restyling', { p_client_id: c.id });
    if (d.error) { toast(errText(d.error), true); return; }
    toast('Restyling di nuovo disponibile');
    await refreshAll();
    loadNotes();
  }

  async function openClient(id, sub) {
    state.current = id ? clientById(id) : null;
    fillForm(state.current);
    renderDrawerHead();
    setSub(sub || 'data');
    $('#clientDrawer .offcanvas-body').scrollTop = 0;   // ogni scheda si apre dall'inizio, con le linguette in vista
    getDrawer().show();
    renderClientDeadlines();
    if (sub === 'visits') loadClientVisits();
    if (state.current) { loadNotes(); loadClientTickets(); loadPayments(); loadReferral(); loadPackage(); }
  }
  $('#newClientBtn').addEventListener('click', function () { state.fromProspect = null; openClient(null); });
  $('#clientDrawer').addEventListener('hidden.bs.offcanvas', function () { state.current = null; state.fromProspect = null; });

  function clientError(msg) { var e = $('#clientError'); e.textContent = msg || ''; e.hidden = !msg; }
  $('#clientForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var f = ev.target;
    if (!f.elements.business_name.value.trim()) { clientError('Il nome dell\'attività è obbligatorio.'); f.elements.business_name.focus(); return; }
    var data = {};
    ['business_name', 'contact_name', 'phone', 'email', 'site_url', 'address', 'plan', 'contract_start_date',
      'subscription_status', 'billing_anchor', 'payment_method', 'stripe_customer_id', 'stripe_subscription_id'].forEach(function (k) {
      var v = f.elements[k].value.trim(); data[k] = v === '' ? null : v;
    });
    var rate = f.elements.monthly_rate.value;
    if (rate !== '') data.monthly_rate = Number(rate);
    else if (!state.current) data.monthly_rate = null;
    var paid = f.elements.paid_months_count.value;
    data.paid_months_count = paid === '' ? 0 : parseInt(paid, 10);
    var cov = f.elements.covered_periods.value;
    data.covered_periods = cov === '' ? 0 : parseInt(cov, 10);
    // copertura cambiata a mano: chiede conferma, perché di solito la cambiano i bonifici
    var cur = state.current;
    if (data.stripe_customer_id && !/^cus_[A-Za-z0-9]+$/.test(data.stripe_customer_id)) { clientError('Lo Stripe customer ID comincia con cus_.'); return; }
    if (data.stripe_subscription_id && !/^sub_[A-Za-z0-9]+$/.test(data.stripe_subscription_id)) { clientError('Lo Stripe subscription ID comincia con sub_.'); return; }
    // cambio di metodo: con Stripe attivo l'abbonamento va chiuso su Stripe, altrimenti continua ad addebitare
    // il menu dà «bonifico:periodico|ordinario|istantaneo»: nel database metodo «bonifico» più il tipo
    var mv = data.payment_method || '';
    data.payment_method = mv ? mv.split(':')[0] : null;
    data.transfer_kind = data.payment_method === 'bonifico' ? (mv.split(':')[1] || 'periodico') : null;
    if (data.payment_method === 'regalo') data.monthly_rate = 0;
    if (cur && cur.payment_method && !data.payment_method) { clientError('Scegli il metodo di pagamento.'); return; }
    var stripeLive = cur && cur.stripe_subscription_id && cur.subscription_status !== 'scaduto'
      ? '\n\nRicordati di annullare l\'abbonamento su Stripe (Dashboard → Clienti → Abbonamento → Annulla), altrimenti continua ad addebitare.' : '';
    if (cur && cur.payment_method && cur.payment_method !== data.payment_method) {
      var warn = data.payment_method === 'bonifico'
        ? (data.transfer_kind === 'contanti' ? 'Passare ' + cur.business_name + ' ai contanti (solo pacchetto annuale)?'
            : 'Passare ' + cur.business_name + ' al ' + KIND_NAME[data.transfer_kind].toLowerCase() + '?') + stripeLive +
          (data.transfer_kind === 'periodico' ? '\nPoi premi «Messaggio bonifico» per mandargli le istruzioni.' : '')
        : data.payment_method === 'regalo'
          ? 'Segnare il sito di ' + cur.business_name + ' come regalo?\n\nCanone a 0 €, niente pagamenti né avvisi.' + stripeLive
          : 'Passare ' + cur.business_name + ' a Stripe?\n\nPoi premi «Link di pagamento Stripe»: il primo addebito parte il giorno dopo la copertura dei bonifici. Ricordagli di disattivare il bonifico periodico.';
      if (!confirm(warn)) return;
    }
    // tariffa cambiata con un abbonamento Stripe attivo: Stripe continua col prezzo vecchio finché non lo cambi lì
    if (cur && cur.payment_method === 'stripe' && data.payment_method === 'stripe' && cur.stripe_subscription_id &&
      cur.subscription_status !== 'scaduto' && data.monthly_rate != null && Number(data.monthly_rate) !== Number(cur.monthly_rate) &&
      !confirm('La tariffa di ' + cur.business_name + ' passa da ' + euro(Number(cur.monthly_rate)) + ' a ' + euro(Number(data.monthly_rate)) + '.\n\n' +
        'Su Stripe l\'abbonamento resta a ' + euro(Number(cur.monthly_rate)) + ': cambialo da Dashboard → Clienti → Abbonamento → Aggiorna abbonamento, ' +
        'altrimenti continua ad addebitare il prezzo vecchio. Salvare?')) return;
    if (cur && (String(cur.billing_anchor || '') !== String(data.billing_anchor || '') || Number(cur.covered_periods || 0) !== data.covered_periods) &&
      !confirm('Stai cambiando a mano il primo giorno di servizio o i canoni coperti.\nDi solito li aggiornano i bonifici che segni in Pagamenti. Salvare comunque?')) return;
    if (data.covered_periods > 0 && !data.billing_anchor) { clientError('Con dei canoni coperti serve anche il primo giorno di servizio.'); return; }
    var btn = $('#clientSave'); btn.disabled = true;
    var place = await placeOf(cur, data.address);
    if (place) { data.lat = place.lat; data.lng = place.lng; }
    var r = state.current
      ? await sb.from('clients').update(data).eq('id', state.current.id).select('id').single()
      : await sb.from('clients').insert(data).select('id').single();
    if (r.error) { btn.disabled = false; clientError(errText(r.error)); return; }
    if (!state.current && state.fromProspect) { await linkProspect(state.fromProspect, r.data.id); state.fromProspect = null; }
    // presentatore (promo «Porta un amico»): si collega dal codice amico, con i controlli nel database
    var code = f.elements.referrer_code.value.trim().toUpperCase();
    var oldCode = (state.current && state.current.referred_by_code) || '';
    var refMsg = '';
    if (code !== oldCode) {
      var rr = await sb.rpc('set_client_referrer', { p_client_id: r.data.id, p_code: code });
      if (rr.error) {
        btn.disabled = false;
        await refreshAll();
        if (!state.current) await openClient(r.data.id);
        clientError('Dati salvati, ma il presentatore non è stato collegato: ' + errText(rr.error));
        return;
      }
      refMsg = rr.data ? ' · presentato da ' + rr.data : ' · presentatore tolto';
    }
    btn.disabled = false;
    toast((state.current ? 'Cliente aggiornato' : 'Cliente creato') + refMsg + (place && place.miss ? ' · indirizzo non trovato sulla mappa' : ''));
    await refreshAll();
    if (state.current) { fillForm(state.current); loadPayments(); loadPackage(); }   // il metodo cambia pagamenti e pacchetto
    else openClient(r.data.id);
  });

  // posizione dell'indirizzo per la mappa: dalla ricerca clienti se c'è già, altrimenti la chiede a Google (1 chiamata)
  async function placeOf(cur, address) {
    if (!address) return { lat: null, lng: null };
    if (cur && cur.address === address && cur.lat != null) return null;   // niente da ricalcolare
    var fp = state.fromProspect;
    if (!cur && fp && fp.address === address && fp.lat != null) return { lat: fp.lat, lng: fp.lng };
    try {
      var g = await sb.functions.invoke('prospect-search', { body: { action: 'geocode', query: address } });
      if (g.error || !g.data || g.data.lat == null) throw new Error('non trovato');
      return { lat: g.data.lat, lng: g.data.lng };
    } catch (e) { return { lat: null, lng: null, miss: true }; }
  }

  /* disdetta: il cliente passa a «Scaduto» (niente più avvisi né ticket); «Riattiva» lo riporta ad attivo */
  $('#cancelClientBtn').addEventListener('click', async function () {
    var c = state.current; if (!c) return;
    if (c.subscription_status !== 'scaduto') {   // disdetta: prima il motivo, poi «Conferma disdetta»
      $('#cReason').value = c.last_payment_status === 'fallito' ? 'pagamento' : 'chiusura';
      $('#cDay').value = todayIso(); $('#cNote').value = '';
      $('#cancelBox').hidden = false; $('#cReason').focus();
      return;
    }
    if (!confirm('Riattivare ' + c.business_name + '?\n\nTorna tra i clienti attivi: riprendono avvisi di pagamento, ticket e area clienti.')) return;
    var btn = this; btn.disabled = true;
    var r = await sb.from('clients').update({ subscription_status: 'attivo' }).eq('id', c.id).select('id').single();
    btn.disabled = false;
    if (r.error) { clientError(errText(r.error)); return; }
    await sb.from('client_cancellations').delete().eq('client_id', c.id);
    toast(c.business_name + ' riattivato');
    await refreshAll();
    if (state.current) fillForm(state.current);
  });

  /* link ticket */
  $('#tokenBtn').addEventListener('click', async function () {
    var c = state.current; if (!c) return;
    if (c.ticket_token_created_at && !confirm('Il link attuale smetterà di funzionare. Continuare?')) return;
    var r = await sb.rpc('rotate_ticket_token', { p_client_id: c.id });
    if (r.error) { toast(errText(r.error), true); return; }
    $('#tokenUrl').value = new URL('ticket.html?t=' + encodeURIComponent(r.data), location.href).href;
    $('#tokenBox').hidden = false;
    $('#tokenBtn').textContent = 'Rigenera link ticket';
    await refreshAll();
  });
  /* link di pagamento Stripe (abbonamento mensile con carta o addebito SEPA) */
  async function invokeFn(name, body) {
    var r = await sb.functions.invoke(name, { body: body });
    if (r.error) {
      var msg = errText(r.error);
      try { var j = await r.error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* risposta senza JSON */ }
      throw new Error(msg);
    }
    if (r.data && r.data.ok === false) throw new Error(r.data.error || 'Errore');
    return r.data;
  }
  function firstName(c) { return c.contact_name ? ' ' + c.contact_name.split(' ')[0] : ''; }
  function checkoutText(c, url, expires, startsOn) {
    return [
      'Ciao' + firstName(c) + ', grazie per aver approvato la bozza! 🎉',
      'Per mettere online il sito manca solo l\'attivazione del canone mensile di ' + euro(c.monthly_rate) + '.',
      '',
      'Puoi pagare con *carta* (anche Apple Pay o Google Pay) oppure con *addebito sul conto* (SEPA, ti basta l\'IBAN). Il pagamento è gestito da Stripe, sicuro e senza costi per te:',
      url,
      '',
      startsOn ? '📌 Oggi non paghi nulla: il primo addebito sarà il ' + fmtDate(startsOn) + ', quando finisce il periodo già pagato.' : null,
      'Poi il canone si rinnova da solo ogni mese e ti arriva la ricevuta per email. Puoi disdire quando vuoi, come da contratto.',
      '',
      'Il link vale fino a ' + fmtTime(expires) + '. Appena ricevo la conferma metto online il sito e ti mando il link. 😊'
    ].filter(function (l) { return l !== null; }).join('\n');
  }
  function renderCheckoutBox(data) {
    var c = state.current, box = $('#checkoutBox');
    var url = data ? data.url : checkoutOpen(c) && isStripe(c) ? c.checkout_url : null;
    box.hidden = !url;
    if (!url) return;
    var expires = data ? data.expires_at : c.checkout_expires_at;
    $('#checkoutUrl').value = url;
    $('#checkoutHint').textContent = (data ? 'Link creato' : 'Link già creato') + ': vale fino a ' + fmtTime(expires) +
      (data && data.starts_on ? '. Oggi il cliente non paga nulla: il primo addebito parte il ' + fmtDate(data.starts_on) + '.' : '.') +
      ' Quando il cliente paga, la scheda si collega da sola a Stripe.';
    var wa = waLink(c.phone, checkoutText(c, url, expires, data && data.starts_on));
    $('#checkoutWa').hidden = !wa;
    if (wa) $('#checkoutWa').href = wa;
  }
  $('#checkoutBtn').addEventListener('click', async function () {
    var c = state.current; if (!c) return;
    if (c.monthly_rate == null || Number(c.monthly_rate) <= 0) { toast('Imposta prima la tariffa del cliente.', true); return; }
    if (checkoutOpen(c) && !confirm('C\'è già un link valido fino a ' + fmtTime(c.checkout_expires_at) + '. Crearne uno nuovo?')) return;
    var btn = $('#checkoutBtn'); btn.disabled = true; btn.textContent = 'Creo il link…';
    try {
      var d = await invokeFn('stripe-checkout', { action: 'create', client_id: c.id });
      await refreshAll();
      renderCheckoutBox(d);
      toast('Link di pagamento creato');
    } catch (e) { toast(errText(e), true); }
    finally { btn.disabled = false; btn.textContent = 'Link di pagamento Stripe'; }
  });
  $('#checkoutCopy').addEventListener('click', function () {
    var v = $('#checkoutUrl').value;
    (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(
      function () { toast('Link copiato'); }, function () { $('#checkoutUrl').select(); document.execCommand('copy'); toast('Link copiato'); });
  });
  // pagamento non riuscito: link della fattura aperta su Stripe, da mandare su WhatsApp
  async function sendInvoiceLink() {
    var c = state.current; if (!c) return;
    try {
      var d = await invokeFn('stripe-checkout', { action: 'invoice', client_id: c.id });
      var text = 'Ciao' + firstName(c) + ', il pagamento del canone del sito di ' + euro(d.amount_cents / 100) + ' non è andato a buon fine ' +
        '(succede per esempio con una carta scaduta o il conto senza fondi). Puoi saldarlo qui, anche con un\'altra carta o con il conto:\n' + d.url +
        '\n\nSe l\'hai già fatto ignora pure questo messaggio, grazie!';
      var wa = waLink(c.phone, text);
      if (wa) { window.open(wa, '_blank', 'noopener'); return; }
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
        function () { toast('Nessun telefono nella scheda: messaggio copiato.'); }, function () { prompt('Link della fattura:', d.url); });
    } catch (e) { toast(errText(e), true); }
  }
  $('#invoiceLinkBtn').addEventListener('click', sendInvoiceLink);

  /* messaggio con le istruzioni passo passo per impostare il bonifico periodico */
  // nome e IBAN del beneficiario restano solo in questo browser (non nel codice né nel database)
  var PAYEE_KEY = 'noifla.payee';
  function askPayee(old) {
    var name = prompt('Intestatario del conto (il tuo nome e cognome, come lo vede la banca):', (old && old.name) || '');
    if (name == null || !name.trim()) return null;
    var iban = prompt('Il tuo IBAN:', (old && old.iban) || '');
    if (iban == null) return null;
    iban = iban.replace(/\s+/g, '').toUpperCase();
    if (!/^IT\d{2}[A-Z]\d{10}[0-9A-Z]{12}$/.test(iban)) { alert('IBAN non valido: deve essere italiano, 27 caratteri, tipo IT60X0542811101000000123456.'); return null; }
    var p = { name: name.trim(), iban: iban };
    localStorage.setItem(PAYEE_KEY, JSON.stringify(p));
    return p;
  }
  function fmtIban(v) { return v.replace(/(.{4})/g, '$1 ').trim(); }
  function parseDay(v) {   // "10/01/2027" o "2027-01-10" -> "2027-01-10"
    var m = String(v || '').trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    var iso = m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : String(v || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    var d = new Date(iso + 'T12:00:00Z');
    return isNaN(d) || d.toISOString().slice(0, 10) !== iso ? null : iso;
  }
  function transferText(c, payee, firstDay) {
    var who = c.contact_name ? ' ' + c.contact_name.split(' ')[0] : '';
    var dom = Number(firstDay.slice(8, 10));
    // bonifico ordinario o istantaneo: lo fa il cliente ogni mese, entro il giorno indicato
    if (c.transfer_kind === 'ordinario' || c.transfer_kind === 'istantaneo') {
      var inst = c.transfer_kind === 'istantaneo';
      return [
        'Ciao' + who + ', grazie per aver approvato la bozza! 🎉',
        'Per il canone del sito puoi fare un *bonifico ' + (inst ? 'istantaneo' : 'ordinario') + '* ogni mese, entro il giorno ' + dom + '.' +
          (inst ? ' Arriva in pochi secondi.' : ' Arriva in 1-2 giorni lavorativi, quindi meglio farlo qualche giorno prima.'),
        '',
        '*Dati per il bonifico* (puoi copiarli da qui):',
        '• *Beneficiario:* ' + payee.name,
        '• *IBAN:* ' + fmtIban(payee.iban),
        '• *Importo:* ' + euro(c.monthly_rate),
        '• *Causale:* ' + c.payment_ref + ' – canone sito',
        '',
        '*Primo bonifico:* entro il ' + fmtDate(firstDay) + '.',
        '',
        '📌 *Importante:* la causale *' + c.payment_ref + '* serve a me per riconoscere il tuo pagamento. Scrivila esattamente così.',
        '',
        'Appena mi arriva il primo bonifico metto online il sito e ti mando il link. Se preferisci non pensarci ogni mese, puoi impostare un bonifico periodico: te lo spiego io. 😊'
      ].join('\n');
    }
    return [
      'Ciao' + who + ', grazie per aver approvato la bozza! 🎉',
      'Ora manca solo l\'ultimo passo per mettere online il sito: impostare il *bonifico periodico* mensile. Si fa una volta sola, poi parte da solo ogni mese e non devi più pensarci.',
      '',
      '*Come fare dall\'app della tua banca* (ci vogliono 5 minuti):',
      '',
      '*1.* Apri l\'app della banca e vai su *Pagamenti* (o «Bonifici»).',
      '',
      '*2.* Scegli *Bonifico periodico* (in alcune app si chiama «Bonifico ricorrente» oppure «Ordine permanente»).',
      '⚠️ Attenzione: non il bonifico normale né quello istantaneo, ma proprio quello *periodico*.',
      '',
      '*3.* Inserisci questi dati (puoi copiarli da qui):',
      '• *Beneficiario:* ' + payee.name,
      '• *IBAN:* ' + fmtIban(payee.iban),
      '• *Importo:* ' + euro(c.monthly_rate),
      '• *Causale:* ' + c.payment_ref + ' – canone sito',
      '',
      '*4.* Imposta la ripetizione:',
      '• *Frequenza:* mensile',
      '• *Data della prima esecuzione:* ' + fmtDate(firstDay),
      '• *Data di fine:* nessuna (se l\'app la chiede per forza, scegli «fino a revoca» o la data più lontana possibile)',
      '',
      '*5.* Controlla il riepilogo e conferma con il codice o con l\'app, come fai di solito.',
      '',
      '*6.* Mandami qui uno *screenshot del riepilogo*: si devono vedere importo, causale e «mensile».',
      '',
      '📌 *Importante:* la causale *' + c.payment_ref + '* serve a me per riconoscere il tuo pagamento. Scrivila esattamente così.',
      '',
      'Appena mi arriva il primo bonifico metto online il sito e ti mando il link. Da lì il bonifico parte da solo il giorno ' + dom + ' di ogni mese.',
      '',
      'Se ti blocchi in qualche passaggio scrivimi pure, oppure facciamo una videochiamata di 5 minuti e lo impostiamo insieme. 😊'
    ].join('\n');
  }
  $('#transferMsgBtn').addEventListener('click', function () {
    var c = state.current; if (!c) return;
    if (!c.payment_ref) { toast('Salva prima il cliente: la causale si crea al salvataggio.', true); return; }
    if (c.monthly_rate == null || Number(c.monthly_rate) <= 0) { toast('Imposta prima la tariffa del cliente.', true); return; }
    var payee = null;
    try { payee = JSON.parse(localStorage.getItem(PAYEE_KEY) || 'null'); } catch (e) { payee = null; }
    if (!payee) { alert('La prima volta servono i tuoi dati per il bonifico. Restano salvati solo in questo browser.'); payee = askPayee(null); if (!payee) return; }
    var ans = prompt('Data della prima esecuzione del bonifico (gg/mm/aaaa).\n\nBeneficiario: ' + payee.name + ' · ' + fmtIban(payee.iban) +
      '\nPer cambiare i tuoi dati scrivi «cambia».', fmtDate(c.billing_anchor || todayIso()));
    if (ans == null) return;
    if (ans.trim().toLowerCase() === 'cambia') { if (askPayee(payee)) toast('Dati del bonifico aggiornati: premi di nuovo «Messaggio bonifico».'); return; }
    var day = parseDay(ans);
    if (!day) { alert('Data non valida: scrivila come 10/01/2027.'); return; }
    var text = transferText(c, payee, day);
    var wa = waLink(c.phone, text);
    if (wa) { window.open(wa, '_blank', 'noopener'); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
      function () { toast('Nessun telefono nella scheda: messaggio copiato, incollalo dove vuoi.'); },
      function () { toast('Nessun telefono nella scheda e copia non riuscita.', true); });
  });

  $('#tokenCopy').addEventListener('click', function () {
    var i = $('#tokenUrl'); i.select();
    (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).then(
      function () { toast('Link copiato'); },
      function () { document.execCommand('copy'); toast('Link copiato'); });
  });

  /* tariffa dopo 36 mesi */
  async function applyLoyalty() {
    var c = state.current; if (!c) return;
    if (isStripe(c)) {
      if (!confirm('Applicare a ' + c.business_name + ' la tariffa di ' + euro(c.loyalty_rate) + ' al posto di ' + euro(c.monthly_rate) + '?\n\n' +
        'Su Stripe il prezzo cambia dalla prossima fattura, senza conguagli.')) return;
      var res;
      try { res = await invokeFn('apply-loyalty-price', { client_id: c.id }); } catch (e) { toast(errText(e), true); return; }
      toast('Nuova tariffa ' + euro(res.rate) + (res.stripe === 'aggiornato' ? ': aggiornata anche su Stripe' : ': registrata nel gestionale'));
      var swa = waLink(c.phone, 'Ciao' + firstName(c) + ', sono passati 36 mesi insieme: da ora il canone del sito scende da ' +
        euro(c.monthly_rate) + ' a ' + euro(res.rate) + ' al mese, in automatico dal prossimo addebito. Non devi fare niente. Grazie per la fiducia!');
      if (swa && confirm('Aprire WhatsApp con il messaggio per ' + c.business_name + ' già scritto?')) window.open(swa, '_blank', 'noopener');
      await refreshAll(); fillForm(state.current); loadNotes();
      return;
    }
    // come paga il cliente da ora in poi: il testo cambia col tipo di bonifico
    var howPay = c.transfer_kind === 'periodico' ? 'cambiare l\'importo del bonifico periodico a '
      : c.transfer_kind === 'contanti' ? 'pagare i prossimi canoni da ' : 'fare i prossimi bonifici da ';
    if (!confirm('Applicare a ' + c.business_name + ' la tariffa di ' + euro(c.loyalty_rate) + ' al posto di ' + euro(c.monthly_rate) + '?\n\n' +
      'Poi scrivi al cliente di ' + howPay + euro(c.loyalty_rate) + ' dal prossimo canone.')) return;
    var d = await sb.rpc('apply_loyalty_rate', { p_client_id: c.id });
    if (d.error) { toast(errText(d.error), true); return; }
    toast('Nuova tariffa ' + euro(d.data) + ': avvisa il cliente di cambiare il bonifico');
    var wa = waLink(c.phone, 'Ciao' + (c.contact_name ? ' ' + c.contact_name.split(' ')[0] : '') + ', sono passati 36 mesi insieme: da ora il canone del sito scende da ' +
      euro(c.monthly_rate) + ' a ' + euro(d.data) + '. Dal prossimo canone ricordati di ' + howPay + euro(d.data) +
      ' (causale ' + c.payment_ref + '). Grazie per la fiducia!');
    if (wa && confirm('Aprire WhatsApp con il messaggio per ' + c.business_name + ' già scritto?')) window.open(wa, '_blank', 'noopener');
    await refreshAll();
    fillForm(state.current);
    loadNotes();
  }

  /* registro note */
  async function loadNotes() {
    var c = state.current; if (!c) return;
    var r = await sb.from('client_notes').select('*').eq('client_id', c.id).order('created_at', { ascending: false });
    var list = $('#noteList'); list.textContent = '';
    if (r.error) { list.appendChild(el('li', { class: 'adm-error', text: errText(r.error) })); return; }
    if (!r.data.length) list.appendChild(el('li', { class: 'adm-muted', text: 'Nessuna nota. Annota qui l\'intervista iniziale e gli accordi presi.' }));
    r.data.forEach(function (n) {
      list.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__meta' }, [badge(LABEL.note[n.kind], n.kind === 'intervista' ? 'info' : 'muted'), el('time', { datetime: n.created_at, text: fmtTime(n.created_at) })]),
        el('p', { class: 'adm-pre', text: n.body })
      ]));
    });
  }
  $('#noteForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var body = $('#noteBody').value.trim();
    if (!state.current) return;
    if (!body) { toast('Scrivi il testo della nota', true); $('#noteBody').focus(); return; }
    var r = await sb.from('client_notes').insert({ client_id: state.current.id, kind: $('#noteKind').value, body: body });
    if (r.error) { toast(errText(r.error), true); return; }
    $('#noteBody').value = '';
    toast('Nota aggiunta');
    loadNotes();
  });

  /* ticket del cliente */
  async function loadClientTickets() {
    var c = state.current; if (!c) return;
    var q = $('#quotaBox'); q.textContent = '';
    q.appendChild(el('span', { class: 'adm-muted', text: 'Modifiche ' + quotaPeriod(c) + ': ' }));
    q.appendChild(quotaBadge(c));
    if (c.plan === 'piano_completo' && c.changes_used_this_month >= c.changes_quota) {
      q.appendChild(el('span', { class: 'adm-hint', text: 'Plafond esaurito: le nuove modifiche sono extra fino al prossimo pagamento.' }));
    }
    var r = await sb.from('tickets').select('*').eq('client_id', c.id).order('created_at', { ascending: false });
    var list = $('#clientTicketList');
    if (r.error) { list.textContent = ''; list.appendChild(el('li', { class: 'adm-error', text: errText(r.error) })); return; }
    var ids = r.data.map(function (t) { return t.id; });
    var w = ids.length ? await sb.from('ticket_work').select('*').in('ticket_id', ids).order('worked_on').order('id') : { data: [] };
    var s = await getSettings();
    var photos = await loadTicketPhotos(ids);
    if (state.current !== c) return;
    list.textContent = '';
    if (w.error) list.appendChild(el('li', { class: 'adm-error', text: 'Registro ore: ' + errText(w.error) }));
    if (photos.error) list.appendChild(el('li', { class: 'adm-error', text: 'Foto: ' + photos.error }));
    if (!r.data.length) list.appendChild(el('li', { class: 'adm-muted', text: 'Nessun ticket.' }));
    r.data.forEach(function (t) {
      var entries = (w.data || []).filter(function (x) { return x.ticket_id === t.id; });
      list.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__meta' }, [
          el('time', { datetime: t.created_at, text: fmtTime(t.created_at) }),
          t.source === 'cliente' ? badge('dal cliente', 'info') : null,
          t.closed_at ? el('span', { class: 'adm-muted', text: 'chiuso il ' + fmtTime(t.closed_at) }) : null
        ]),
        el('div', { class: 'adm-log__row' }, [
          el('div', null, [el('strong', { text: t.title }), t.description ? el('p', { class: 'adm-pre adm-muted', text: t.description }) : null]),
          el('div', { class: 'adm-log__ctl' }, [ticketSelect(t, 'category'), statusSelect(t)])
        ]),
        photoBlock(t, photos.filter(function (x) { return x.ticket_id === t.id; }), c),
        workBlock(t, entries, Number(s.hourly_rate), c)
      ]));
    });
  }

  /* foto dei ticket: spazio privato «ticket-photos», indirizzi validi un'ora */
  var PHOTO_BUCKET = 'ticket-photos', PHOTO_MAX = 12;
  async function loadTicketPhotos(ids) {
    var out = [];
    if (!ids.length) return out;
    var r = await sb.from('ticket_photos').select('*').in('ticket_id', ids).order('created_at');
    if (r.error) { out.error = errText(r.error); return out; }
    if (!r.data.length) return out;
    var sg = await sb.storage.from(PHOTO_BUCKET).createSignedUrls(r.data.map(function (p) { return p.path; }), 3600);
    if (sg.error) { out.error = errText(sg.error); return out; }
    var urlOf = {};
    (sg.data || []).forEach(function (x) { if (x.signedUrl) urlOf[x.path] = x.signedUrl; });
    r.data.forEach(function (p) { if (urlOf[p.path]) { p.url = urlOf[p.path]; out.push(p); } });
    return out;
  }
  // foto rimpicciolita nel browser: lato lungo 1600 px, JPEG (pesa poco e si apre ovunque)
  function shrinkImage(file) {
    return createImageBitmap(file).then(function (bmp) {
      var k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      var cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      if (bmp.close) bmp.close();
      return new Promise(function (ok, ko) { cv.toBlob(function (b) { b ? ok(b) : ko(new Error('foto non leggibile')); }, 'image/jpeg', 0.82); });
    }, function () { throw new Error('«' + file.name + '» non è una foto che il browser sa aprire'); });
  }
  function photoBlock(t, photos, c) {
    var box = el('div', { class: 'adm-photos' });
    var grid = el('div', { class: 'adm-photos__grid' });
    photos.forEach(function (p) {
      var del = el('button', { class: 'adm-photos__del', type: 'button', title: 'Elimina la foto', 'aria-label': 'Elimina la foto', text: '×' });
      del.addEventListener('click', async function () {
        if (!confirm('Eliminare questa foto? Non si può recuperare.')) return;
        del.disabled = true;
        var a = await sb.storage.from(PHOTO_BUCKET).remove([p.path]);
        var b = a.error ? a : await sb.from('ticket_photos').delete().eq('id', p.id);
        if (b.error) { toast(errText(b.error), true); del.disabled = false; return; }
        toast('Foto eliminata');
        if (state.photoCount && state.photoCount[t.id]) state.photoCount[t.id]--;
        loadClientTickets(); renderTickets();
      });
      grid.appendChild(el('figure', { class: 'adm-photos__item' }, [
        el('a', { href: p.url, target: '_blank', rel: 'noopener', title: 'Apri la foto' }, [el('img', { src: p.url, alt: 'Foto del ticket «' + t.title + '»', loading: 'lazy' })]),
        p.source === 'cliente' ? el('figcaption', { text: 'dal cliente' }) : null,
        del
      ]));
    });
    if (photos.length) box.appendChild(grid);
    var input = el('input', { type: 'file', accept: 'image/*', multiple: 'multiple', hidden: 'hidden', 'aria-label': 'Scegli le foto da allegare' });
    var pick = el('button', { class: 'pill pill--sm', type: 'button', text: photos.length ? 'Aggiungi foto' : 'Allega foto' });
    pick.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', async function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      if (!files.length) return;
      if (photos.length + files.length > PHOTO_MAX) { toast('Al massimo ' + PHOTO_MAX + ' foto per ticket', true); return; }
      pick.disabled = true;
      var done = 0;
      for (var i = 0; i < files.length; i++) {
        pick.textContent = 'Carico ' + (i + 1) + ' di ' + files.length + '…';
        try {
          var blob = await shrinkImage(files[i]);
          var path = c.id + '/' + t.id + '/' + crypto.randomUUID() + '.jpg';
          var up = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error;
          var ins = await sb.from('ticket_photos').insert({ ticket_id: t.id, path: path, source: 'admin', size_bytes: blob.size });
          if (ins.error) { await sb.storage.from(PHOTO_BUCKET).remove([path]); throw ins.error; }
          done++;
        } catch (e) { toast(errText(e), true); }
      }
      if (done) {
        toast(done === 1 ? 'Foto allegata: la vede anche il cliente' : done + ' foto allegate: le vede anche il cliente');
        state.photoCount = state.photoCount || {};
        state.photoCount[t.id] = (state.photoCount[t.id] || 0) + done;
        renderTickets();
      }
      loadClientTickets();
    });
    box.appendChild(el('div', { class: 'adm-work__row' }, [pick, input,
      el('span', { class: 'adm-hint', text: photos.length ? photos.length + ' foto · le vede anche il cliente' : 'Per esempio il prima e dopo del lavoro: le vede anche il cliente' })]));
    return box;
  }

  /* registro ore del ticket: stima da far approvare al cliente, sessioni di lavoro, totale a quarti d'ora */
  state.workOpen = {};
  function fmtMin(m) {
    m = Number(m) || 0;
    var h = Math.floor(m / 60), r = m % 60;
    return h ? h + ' h' + (r ? ' ' + r + ' min' : '') : r + ' min';
  }
  function billableMin(m) { return m > 0 ? Math.max(15, Math.ceil(m / 15) * 15) : 0; }
  function workBlock(t, entries, rate, c) {
    var total = entries.reduce(function (a, x) { return a + x.minutes; }, 0);
    var bill = billableMin(total), paid = t.category === 'extra_preventivo';
    var est = t.estimate_minutes;
    var EST = { proposta: ['Stima da approvare', 'warn'], approvata: ['Stima approvata', 'ok'], rifiutata: ['Stima rifiutata', 'bad'] };

    var sum = el('summary', null, [
      el('span', { text: total ? 'Ore: ' + fmtMin(total) + (paid ? (t.work_paid_at ? ' · pagate ' : ' · da pagare ') + fmtMin(bill) + ' = ' + euro(bill * rate / 60) : ' · incluse') : 'Registro ore' }),
      est ? badge(EST[t.estimate_status][0] + ' (' + fmtMin(est) + ')', EST[t.estimate_status][1]) : null
    ]);
    var box = el('details', { class: 'adm-work' }, [sum]);
    box.open = !!state.workOpen[t.id];
    box.addEventListener('toggle', function () { state.workOpen[t.id] = box.open; });

    // stima
    var estIn = el('input', { class: 'adm-input adm-input--auto adm-input--sm', type: 'number', min: '1', max: '6000', step: '5',
      placeholder: 'minuti', 'aria-label': 'Stima in minuti', value: est || null });
    var estBtn = el('button', { class: 'pill pill--sm', type: 'button', text: est ? 'Cambia stima' : 'Proponi stima' });
    estBtn.addEventListener('click', async function () {
      var m = parseInt(estIn.value, 10);
      if (!(m >= 1 && m <= 6000)) { toast('Scrivi la stima in minuti (es. 60 per un\'ora)', true); estIn.focus(); return; }
      estBtn.disabled = true;
      var r = await sb.from('tickets').update({ estimate_minutes: m, estimate_status: 'proposta', estimate_answered_at: null }).eq('id', t.id);
      estBtn.disabled = false;
      if (r.error) { toast(errText(r.error), true); return; }
      toast('Stima proposta: il cliente la approva dalla sua area clienti');
      state.workOpen[t.id] = true;
      loadClientTickets();
    });
    var estRow = el('div', { class: 'adm-work__row' }, [el('span', { class: 'adm-muted', text: 'Stima:' }), estIn, estBtn]);
    if (est && t.estimate_status === 'proposta') {
      var wa = waLink(c.phone, 'Ciao' + (c.contact_name ? ' ' + c.contact_name.split(' ')[0] : '') + ', per la richiesta «' + t.title +
        '» la stima è di circa ' + fmtMin(est) + (paid ? ' (' + euro(billableMin(est) * rate / 60) + ')' : '') +
        '. La trovi nella tua area clienti, dal link che ti ho mandato: approvala lì e inizio subito.');
      if (wa) estRow.appendChild(el('a', { class: 'pill pill--sm', href: wa, target: '_blank', rel: 'noopener', text: 'Avvisa su WhatsApp' }));
    }
    if (est && t.estimate_answered_at) estRow.appendChild(el('span', { class: 'adm-hint', text: 'risposta del ' + fmtTime(t.estimate_answered_at) }));
    box.appendChild(estRow);
    if (est && total > est) box.appendChild(el('p', { class: 'adm-hint adm-work__over', text: 'Hai superato la stima di ' + fmtMin(total - est) + ': chiedi conferma al cliente prima di continuare.' }));
    if (paid && est && t.estimate_status !== 'approvata') box.appendChild(el('p', { class: 'adm-hint', text: 'Inizia il lavoro quando il cliente ha approvato la stima.' }));

    // sessioni di lavoro
    var ul = el('ul', { class: 'adm-work__list' });
    entries.forEach(function (x) {
      var del = el('button', { class: 'adm-link', type: 'button', text: 'Elimina', 'aria-label': 'Elimina la riga del ' + fmtDate(x.worked_on) });
      del.addEventListener('click', async function () {
        if (!confirm('Eliminare questa riga del registro?\n\n' + fmtDate(x.worked_on) + ' · ' + fmtMin(x.minutes) + ' · ' + x.note)) return;
        var r = await sb.from('ticket_work').delete().eq('id', x.id);
        if (r.error) { toast(errText(r.error), true); return; }
        toast('Riga eliminata');
        loadClientTickets();
      });
      ul.appendChild(el('li', null, [el('span', { class: 'adm-muted', text: fmtDate(x.worked_on) }), el('strong', { text: fmtMin(x.minutes) }), el('span', { text: x.note }), del]));
    });
    if (entries.length) box.appendChild(ul);

    var day = el('input', { class: 'adm-input adm-input--auto adm-input--sm', type: 'date', value: todayIso(), 'aria-label': 'Giorno' });
    var mins = el('input', { class: 'adm-input adm-input--auto adm-input--sm', type: 'number', min: '1', max: '720', step: '5', placeholder: 'minuti', 'aria-label': 'Minuti di lavoro' });
    var note = el('input', { class: 'adm-input adm-input--sm', maxlength: '300', placeholder: 'Cosa hai fatto (lo vede il cliente)', 'aria-label': 'Cosa hai fatto' });
    var add = el('button', { class: 'pill pill--sm pill--solid', type: 'submit', text: 'Aggiungi' });
    var form = el('form', { class: 'adm-work__row adm-work__add', novalidate: 'novalidate' }, [day, mins, note, add]);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var m = parseInt(mins.value, 10), n = note.value.trim();
      if (!day.value) { toast('Scegli il giorno', true); day.focus(); return; }
      if (!(m >= 1 && m <= 720)) { toast('Scrivi i minuti di lavoro (da 1 a 720)', true); mins.focus(); return; }
      if (n.length < 3) { toast('Scrivi cosa hai fatto: il cliente lo legge nella sua area', true); note.focus(); return; }
      add.disabled = true;
      var r = await sb.from('ticket_work').insert({ ticket_id: t.id, worked_on: day.value, minutes: m, note: n });
      add.disabled = false;
      if (r.error) { toast(errText(r.error), true); return; }
      toast('Aggiunte ' + fmtMin(m) + ' al registro');
      state.workOpen[t.id] = true;
      loadClientTickets();
    });
    box.appendChild(form);
    if (paid && total > 0) {
      if (t.work_paid_at) {
        var undo = el('button', { class: 'adm-link', type: 'button', text: 'Annulla pagamento' });
        undo.addEventListener('click', async function () {
          if (!confirm('Togliere il pagamento di «' + t.title + '»? Sparisce anche da Fatturato.')) return;
          var r = await sb.rpc('ticket_work_unpaid', { p_ticket: t.id });
          if (r.error) { toast(errText(r.error), true); return; }
          toast('Pagamento tolto');
          state.workOpen[t.id] = true;
          await refreshAll(); loadClientTickets();
        });
        box.appendChild(el('div', { class: 'adm-work__row' }, [badge('Pagato il ' + fmtDate(t.work_paid_at), 'ok'), undo]));
      } else {
        box.appendChild(el('div', { class: 'adm-work__row' }, [el('span', { class: 'adm-muted', text: 'Pagamento:' }),
          payControls(t, Math.round(bill * rate / 60 * 100), function () { state.workOpen[t.id] = true; loadClientTickets(); })]));
      }
    }
    box.appendChild(el('p', { class: 'adm-hint', text: paid
      ? 'Si conta a quarti d\'ora, minimo 15 minuti, a ' + euro(rate) + '/ora. Il cliente vede righe e totale nella sua area.'
      : 'Il ticket è incluso nel piano: il cliente vede il tempo ma non paga. Per farlo pagare cambia la categoria in «Extra».' }));
    return box;
  }
  $('#ticketForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var c = state.current, title = $('#tTitle').value.trim();
    if (!c || !title) { $('#tTitle').focus(); return; }
    var cat = $('#tCategory').value;
    if (cat === 'modifica_inclusa' && c.plan === 'piano_completo' && c.changes_used_this_month >= c.changes_quota &&
      !confirm('Il cliente ha già usato ' + c.changes_used_this_month + '/' + c.changes_quota + ' modifiche ' + quotaPeriod(c) + '. Registrarla comunque come inclusa?')) return;
    var r = await sb.from('tickets').insert({ client_id: c.id, title: title, description: $('#tDesc').value.trim() || null, category: cat, source: 'admin' });
    if (r.error) { toast(errText(r.error), true); return; }
    $('#tTitle').value = ''; $('#tDesc').value = '';
    toast('Ticket aperto');
    await refreshAll();
    loadClientTickets();
  });

  /* pagamenti */
  function fillPayForm(c) {
    $('#pAmount').value = c.monthly_rate != null ? Number(c.monthly_rate).toFixed(2) : '';
    $('#pDate').value = todayIso();
    $('#pMonths').value = 1;
    $('#pNote').value = '';
    $('#pStart').value = todayIso();
    $('#pStartWrap').hidden = !!c.billing_anchor;
    updatePayHint();
  }
  // spiega cosa succede prima di salvare
  function updatePayHint() {
    var c = state.current; if (!c) return;
    var months = parseInt($('#pMonths').value, 10) || 0;
    var amount = Number($('#pAmount').value || 0), rate = Number(c.monthly_rate || 0);
    var t;
    if (months === 0) t = 'Incasso che non è un canone (per esempio un extra): non sposta la copertura.';
    else if (!c.billing_anchor) t = 'Primo bonifico: la copertura parte dalla data «Il servizio parte dal» e copre ' + months + (months === 1 ? ' canone.' : ' canoni.');
    else t = 'Copre ' + months + (months === 1 ? ' canone' : ' canoni') + ' dopo il ' + fmtDate(c.paid_until) + '.';
    if (months > 0 && rate && Math.abs(amount - rate * months) > 0.009) t += ' Attenzione: ' + months + ' × ' + euro(rate) + ' = ' + euro(rate * months) + ', diverso dall\'importo.';
    $('#payHint').textContent = t;
  }
  ['#pAmount', '#pMonths'].forEach(function (s) { $(s).addEventListener('input', updatePayHint); });

  async function loadPayments() {
    var c = state.current; if (!c) return;
    var sum = $('#paySummary'); sum.textContent = '';
    if (noMethod(c) || isGift(c)) {
      sum.appendChild(badge(methodName(c), isGift(c) ? 'ok' : 'warn'));
      $('#payForm').hidden = true;
      var nh = $('#stripePayHint');
      nh.hidden = false;
      nh.textContent = isGift(c) ? 'Sito in regalo: nessun canone e nessun pagamento da segnare.'
        : 'Prima scegli il metodo di pagamento nella scheda Dati e salva: poi qui compaiono i pagamenti.';
      var pl = $('#paymentList'); pl.textContent = '';
      pl.appendChild(el('li', { class: 'adm-muted', text: 'Nessun pagamento registrato.' }));
      return;
    }
    if (isStripe(c)) {
      sum.appendChild(badge('Stripe', 'info'));
      sum.appendChild(badge(c.stripe_subscription_id ? 'Abbonamento collegato' : 'Abbonamento non ancora attivato', c.stripe_subscription_id ? 'ok' : 'warn'));
    } else {
      sum.appendChild(el('span', { class: 'adm-muted', text: 'Causale:' }));
      sum.appendChild(badge(c.payment_ref || '–', 'info'));
    }
    sum.appendChild(badge('Canone ' + euro(c.monthly_rate), 'muted'));
    sum.appendChild(c.paid_until ? badge('Coperto fino al ' + fmtDate(c.paid_until), 'muted') : badge(isStripe(c) ? 'Nessun pagamento' : 'Nessun bonifico', 'muted'));
    if (c.bank_stage && c.bank_stage !== 'in_regola') sum.appendChild(stageBadge(c));
    $('#payForm').hidden = isStripe(c) || isCash(c);   // in contanti si paga solo il pacchetto annuale
    var sh = $('#stripePayHint');
    sh.hidden = !isStripe(c) && !isCash(c);
    sh.textContent = isCash(c) ? 'Paga in contanti: solo il pacchetto annuale, da registrare nella scheda «Pacchetto annuale». Dagli sempre la fattura.'
      : !c.stripe_subscription_id
      ? 'Il cliente paga con Stripe ma l\'abbonamento non è ancora attivo: dalla scheda Dati crea il «Link di pagamento Stripe» e mandaglielo. I pagamenti compariranno qui da soli.'
      : 'I pagamenti Stripe arrivano qui da soli, con il periodo che coprono. Se il cliente vuole passare al bonifico, cambia il metodo nella scheda Dati e annulla l\'abbonamento su Stripe.';
    fillPayForm(c);

    var r = await sb.from('payments').select('*').eq('client_id', c.id).order('id', { ascending: false });
    if (!state.current || state.current.id !== c.id) return;
    var list = $('#paymentList'); list.textContent = '';
    if (r.error) { list.appendChild(el('li', { class: 'adm-error', text: errText(r.error) })); return; }
    if (!r.data.length) list.appendChild(el('li', { class: 'adm-muted', text: 'Nessun pagamento registrato.' }));
    var last = r.data.filter(function (p) { return p.method !== 'stripe'; })[0];
    r.data.forEach(function (p) {
      var ctl = null;
      if (last && p.id === last.id && p.method === 'bonifico' && !p.annual_package_id) {
        ctl = el('button', { class: 'pill', type: 'button', text: 'Annulla' });
        ctl.addEventListener('click', async function () {
          if (!confirm('Annullare il bonifico da ' + euro(p.amount_cents / 100) + ' del ' + fmtDate(p.paid_at) + '? Usalo solo se lo hai segnato per errore.')) return;
          ctl.disabled = true;
          var u = await sb.rpc('undo_transfer', { p_payment_id: p.id });
          if (u.error) { toast(errText(u.error), true); ctl.disabled = false; return; }
          toast('Bonifico annullato');
          await afterPaymentChange();
        });
      }
      var method = p.method || 'stripe';
      list.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__meta' }, [badge(LABEL.method[method] || method, TONE.method[method]),
          p.status !== 'pagato' ? badge(LABEL.pay[p.status], TONE.pay[p.status]) : null,
          el('time', { text: fmtDate(p.paid_at || p.created_at) })]),
        el('div', { class: 'adm-log__row' }, [
          el('div', null, [
            el('strong', { text: (p.amount_cents / 100).toLocaleString('it-IT', { style: 'currency', currency: (p.currency || 'eur').toUpperCase() }) }),
            el('p', { class: 'adm-muted', text: p.covers_from
              ? 'Copre dal ' + fmtDate(p.covers_from) + ' al ' + fmtDate(p.covers_to) + ' (' + p.months + (p.months === 1 ? ' canone)' : ' canoni)')
              : (method === 'bonifico' ? 'Non è un canone' : (p.period_start ? fmtDate(p.period_start) + ' → ' + fmtDate(p.period_end) : p.stripe_invoice_id || '')) }),
            p.note ? el('p', { class: 'adm-muted', text: p.note }) : null]),
          ctl
        ])
      ]));
    });
  }
  async function afterPaymentChange() {
    var id = state.current && state.current.id;
    await refreshAll();
    if (id) state.current = clientById(id);
    if (!state.current) return;
    renderDrawerHead(); fillForm(state.current);
    loadPayments(); loadReferral(); loadPackage(); loadNotes();
  }
  $('#payForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var c = state.current; if (!c) return;
    var amount = $('#pAmount').value, day = $('#pDate').value, months = parseInt($('#pMonths').value, 10);
    if (amount === '' || Number(amount) < 0) { toast('Scrivi l\'importo ricevuto', true); $('#pAmount').focus(); return; }
    if (!day) { toast('Scrivi la data del bonifico', true); $('#pDate').focus(); return; }
    if (isNaN(months) || months < 0 || months > 24) { toast('I canoni vanno da 0 a 24', true); return; }
    var btn = $('#paySave'); btn.disabled = true;
    var r = await sb.rpc('record_transfer', {
      p_client_id: c.id, p_amount: Number(amount), p_received_on: day, p_months: months,
      p_starts_on: c.billing_anchor ? null : ($('#pStart').value || day), p_note: $('#pNote').value.trim() || null
    });
    btn.disabled = false;
    if (r.error) { toast(errText(r.error), true); return; }
    toast(r.data && r.data.paid_until ? 'Bonifico segnato: coperto fino al ' + fmtDate(r.data.paid_until) : 'Incasso segnato');
    await afterPaymentChange();
  });

  /* porta un amico */
  async function setRewardStatus(r, status, label) {
    var c = clientById(r.beneficiary_id);
    if (!confirm(label + (c ? ' per ' + c.business_name : '') + '?')) return;
    var u = await sb.from('referral_rewards').update({ status: status }).eq('id', r.id);
    if (u.error) { toast(errText(u.error), true); return; }
    toast('Premio aggiornato');
    await refreshAll();
    loadReferral();
  }
  async function loadReferral() {
    var c = state.current; if (!c) return;
    var sum = $('#referralSummary'); sum.textContent = '';
    sum.appendChild(el('span', { class: 'adm-muted', text: 'Codice amico:' }));
    sum.appendChild(badge(c.referral_code || '–', 'info'));
    sum.appendChild(badge((c.referral_friends || 0) + ((c.referral_friends || 0) === 1 ? ' amico presentato' : ' amici presentati'), 'muted'));
    sum.appendChild(badge((c.referral_months_applied || 0) + ((c.referral_months_applied || 0) === 1 ? ' mese gratis ricevuto' : ' mesi gratis ricevuti'), 'ok'));
    if (c.referred_by_name) sum.appendChild(badge('Presentato da ' + c.referred_by_name, 'muted'));

    var list = $('#rewardList'); list.textContent = '';
    var r = await sb.from('referral_rewards').select('*').eq('beneficiary_id', c.id).order('created_at', { ascending: false });
    if (r.error) { list.appendChild(el('li', { class: 'adm-error', text: errText(r.error) })); }
    else {
      if (!r.data.length) list.appendChild(el('li', { class: 'adm-muted', text: 'Nessun premio. Arrivano quando un amico presentato paga il primo canone.' }));
      else if (isStripe(c) && r.data.some(function (w) { return w.status === 'da_applicare' && w.kind !== 'targhetta'; })) {
        list.appendChild(el('li', { class: 'adm-hint', text: 'Con Stripe i mesi gratis diventano un credito al prossimo pagamento del cliente: il canone dopo sarà da 0 €.' }));
      }
      r.data.forEach(function (w) {
        var st = rewardStatus(w), ctl = el('div', { class: 'adm-log__ctl' });
        if (w.status === 'da_applicare') {
          if (w.kind !== 'targhetta' && !isStripe(c)) {
            var done = el('button', { class: 'pill', type: 'button', text: 'Applica ora' });
            done.disabled = !c.billing_anchor;
            if (!c.billing_anchor) done.title = 'Si applica dopo il primo bonifico del cliente';
            done.addEventListener('click', async function () {
              done.disabled = true;
              var a = await sb.rpc('apply_free_month', { p_reward_id: w.id });
              if (a.error) { toast(errText(a.error), true); done.disabled = false; return; }
              toast('Mese gratis applicato: la copertura si allunga di un mese');
              await afterPaymentChange();
            });
            ctl.appendChild(done);
          }
          var cancel = el('button', { class: 'pill', type: 'button', text: 'Annulla' });
          cancel.addEventListener('click', function () { setRewardStatus(w, 'annullato', 'Annullare questo premio'); });
          ctl.appendChild(cancel);
        }
        list.appendChild(el('li', { class: 'adm-log__item' }, [
          el('div', { class: 'adm-log__meta' }, [badge(st[0], st[1]), el('time', { text: fmtTime(w.applied_at || w.created_at) }),
            w.amount_cents ? el('span', { text: euro(w.amount_cents / 100) }) : null]),
          el('div', { class: 'adm-log__row' }, [
            el('div', null, [el('strong', { text: LABEL.reward[w.kind] }), w.note ? el('p', { class: 'adm-muted', text: w.note }) : null]),
            ctl
          ])
        ]));
      });
    }

    var fl = $('#friendList'); fl.textContent = '';
    var friends = state.clients.filter(function (x) { return x.referred_by === c.id; });
    if (!friends.length) fl.appendChild(el('li', { class: 'adm-muted', text: 'Nessun amico presentato.' }));
    friends.forEach(function (x) {
      var name = el('button', { class: 'adm-link', type: 'button', text: x.business_name });
      name.addEventListener('click', function () { openClient(x.id, 'referral'); });
      fl.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__row' }, [name, x.paid_months_count >= 1
          ? badge('Primo canone pagato', 'ok') : badge('In attesa del primo canone', 'warn')])
      ]));
    });
  }

  /* pacchetto annuale a prezzo scontato, pagato con un solo bonifico */
  async function afterPackageChange(msg) {
    toast(msg);
    await afterPaymentChange();
  }
  // marca da bollo da 2€ sulle fatture senza IVA sopra 77,47€, a carico del cliente
  function bollo(eur) { return eur > 77.47 ? 2 : 0; }
  // messaggio per il cliente con il pacchetto annuale in scadenza (ends = ultimo giorno coperto, AAAA-MM-GG)
  function packageEndText(c, st, ends) {
    var who = c.contact_name ? ' ' + c.contact_name.split(' ')[0] : '';
    var reduced = c.loyalty_state === 'da_applicare';            // 36 canoni raggiunti ma tariffa non ancora applicata
    var rate = Number(reduced ? c.loyalty_rate : c.monthly_rate || 0);
    var months = st.package_paid_months + st.package_gift_months;
    var base = Number(reduced ? c.package_price_reduced : c.package_price), stamp = bollo(base);
    var next = new Date(ends + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
    var nextIso = next.toISOString().slice(0, 10);
    return [
      'Ciao' + who + ', ti scrivo perché il tuo pacchetto annuale del sito finisce il ' + fmtDate(ends) + '.',
      reduced ? 'Buone notizie: hai superato i 36 canoni, quindi da ora il canone scende a ' + euro(rate) + ' al mese. 🎉' : null,
      'Per continuare senza interruzioni hai due possibilità:',
      '',
      '*1. Rinnovare il pacchetto annuale*: ' + euro(base) + (stamp ? ' (+ ' + euro(stamp) + ' di bollo)' : '') +
        (isCash(c) ? ' in contanti (o con un solo bonifico)' : ' con un solo bonifico') + ' per altri ' + months + ' mesi di servizio, invece di ' + euro(rate * months) + ' pagando mese per mese.',
      '',
      '*2. Passare al pagamento mensile*: imposti un bonifico periodico di ' + euro(rate) + ' al mese, con prima esecuzione il ' +
        fmtDate(nextIso) + ' e causale *' + c.payment_ref + ' – canone sito*.',
      '',
      'Dimmi quale preferisci e ti mando tutti i dati. Grazie per la fiducia! 😊'
    ].filter(function (l) { return l !== null; }).join('\n');
  }
  async function getSettings() {
    if (state.settings) return state.settings;
    var r = await sb.from('settings').select('package_enabled, package_paid_months, package_gift_months, rate_completo, rate_base, loyalty_rate_completo, loyalty_rate_base, hourly_rate, ' +
      'package_price_completo, package_price_base, package_price_completo_ridotto, package_price_base_ridotto').eq('id', 1).maybeSingle();
    state.settings = r.data || { package_enabled: true, package_paid_months: 12, package_gift_months: 0,
      rate_completo: 49, rate_base: 29, loyalty_rate_completo: 29, loyalty_rate_base: 24, hourly_rate: 20,
      package_price_completo: 499, package_price_base: 299, package_price_completo_ridotto: 299, package_price_base_ridotto: 249 };
    return state.settings;
  }
  async function loadPackage() {
    var c = state.current; if (!c) return;
    var sum = $('#packageSummary'), body = $('#packageBody'), list = $('#packageList');
    var st = await getSettings();
    var r = await sb.from('annual_packages').select('*').eq('client_id', c.id).order('created_at', { ascending: false });
    if (!state.current || state.current.id !== c.id) return;   // nel frattempo è stata aperta un'altra scheda
    sum.textContent = ''; body.textContent = ''; list.textContent = '';
    if (r.error) { list.appendChild(el('li', { class: 'adm-error', text: errText(r.error) })); return; }
    var open = r.data.filter(function (p) { return ['in_attesa', 'pagato', 'attivo'].indexOf(p.status) >= 0; })[0];

    if (open) {
      var total = open.paid_months + open.gift_months;
      sum.appendChild(badge(LABEL.pkg[open.status], TONE.pkg[open.status]));
      // con Stripe l'importo salvato è il prezzo e il bollo è una riga a parte della fattura;
      // con bonifico e contanti è già quanto ricevuto (bollo compreso)
      var pkgEur = open.amount_cents / 100, pkgTot = pkgEur + (open.stripe_invoice_id ? bollo(pkgEur) : 0);
      sum.appendChild(badge(open.paid_months + ' canoni da ' + euro(open.monthly_rate_cents / 100) +
        (open.status === 'in_attesa' ? ', da pagare ' : ', pagato ') + euro(pkgTot), 'muted'));
      if (open.status !== 'in_attesa') sum.appendChild(badge('Mese ' + open.months_used + ' di ' + total, 'info'));
      // il pacchetto non è rimborsabile: se il cliente disdice, il servizio va avanti fino alla fine
      var left = total - open.months_used;
      var ends = open.id === c.package_id ? c.package_ends_at : null;
      var refund = open.id === c.package_id && c.package_refund_cents != null ? c.package_refund_cents
        : Math.round(open.amount_cents * left / total);
      if (open.status !== 'in_attesa') {
        body.appendChild(el('p', { class: 'adm-muted', text: (ends ? 'Fine: ' + fmtDate(ends) + ' · ' : '') +
          left + (left === 1 ? ' canone rimasto.' : ' canoni rimasti.') + ' Il pacchetto non è rimborsabile: se il cliente disdice, ' +
          'il servizio resta attivo fino alla fine. Un mese prima ti arriva l\'email: ' +
          (isStripe(c) ? 'proponigli di rinnovare il pacchetto, altrimenti l\'abbonamento Stripe riparte da solo.'
            : isCash(c) ? 'proponigli di rinnovare il pacchetto.'
            : c.transfer_kind === 'periodico' ? 'scrivigli di riattivare il bonifico periodico o di rinnovare il pacchetto.'
            : 'scrivigli di riprendere i bonifici mensili o di rinnovare il pacchetto.') }));
        // nell'ultimo mese: messaggio WhatsApp già scritto con rinnovo o passaggio al mensile
        var daysLeft = ends ? Math.round((new Date(String(ends).slice(0, 10) + 'T12:00:00Z') - new Date(todayIso() + 'T12:00:00Z')) / 86400000) : null;
        if (daysLeft != null && daysLeft <= 35) {
          var wa = waLink(c.phone, packageEndText(c, st, String(ends).slice(0, 10)));
          body.appendChild(wa
            ? el('a', { class: 'pill pill--solid', href: wa, target: '_blank', rel: 'noopener noreferrer', text: 'Scrivigli su WhatsApp' })
            : el('p', { class: 'adm-hint', text: 'Il pacchetto finisce tra poco: aggiungi il telefono nella scheda per scrivergli su WhatsApp.' }));
        }
      } else if (open.stripe_invoice_url) {
        body.appendChild(el('p', { class: 'adm-hint', text: 'Fattura Stripe inviata per email al cliente: si paga con carta o SEPA. Quando la paga, il credito si carica da solo e scala i canoni dell\'abbonamento.' }));
        var pwa = waLink(c.phone, 'Ciao' + firstName(c) + ', ecco il link per pagare il pacchetto annuale del sito (' + euro(open.amount_cents / 100) +
          '), con carta o addebito sul conto:\n' + open.stripe_invoice_url + '\n\nGrazie! 😊');
        var prow = el('div', { class: 'adm-actions' }, [el('a', { class: 'pill', href: open.stripe_invoice_url, target: '_blank', rel: 'noopener noreferrer', text: 'Apri la fattura' })]);
        if (pwa) prow.appendChild(el('a', { class: 'pill', href: pwa, target: '_blank', rel: 'noopener noreferrer', text: 'Mandala su WhatsApp' }));
        body.appendChild(prow);
      } else {
        body.appendChild(el('p', { class: 'adm-hint', text: 'Pacchetto aperto e mai pagato: annullalo e crealo di nuovo.' }));
      }
      if (open.stripe_invoice_id && open.status !== 'in_attesa') {
        body.appendChild(el('p', { class: 'adm-hint', text: 'Pagato con Stripe: il credito scala da solo i canoni dell\'abbonamento, che restano da 0 € finché basta. Se il cliente non ha ancora l\'abbonamento, manda il «Link di pagamento Stripe» dalla scheda Dati.' }));
      }
      var close = el('button', { class: 'pill', type: 'button', text: open.status === 'in_attesa' ? 'Annulla' : 'Chiudi prima della fine' });
      close.addEventListener('click', async function () {
        var note = open.status === 'in_attesa' ? 'Annullato prima del pagamento' : prompt('Chiudere il pacchetto di ' + c.business_name + ' prima della fine?\n\n' +
          'I canoni non ancora iniziati vengono tolti dalla copertura.\n' +
          '• Risoluzione per inadempimento del cliente (Art. 15): nessun rimborso.\n' +
          '• Chiudi tu il servizio (recesso o cessazione): rimborso di ' + euro(refund / 100) + (open.stripe_invoice_id ? ', da fare a mano su Stripe (e azzera il credito residuo).\n\n' : ' con un bonifico al cliente.\n\n') +
          'Qui viene solo registrato. Nota:', 'Risoluzione Art. 15, nessun rimborso');
        if (note === null) return;
        if (open.status === 'in_attesa' && !confirm('Annullare il pacchetto non pagato di ' + c.business_name + '?')) return;
        close.disabled = true;
        if (open.stripe_invoice_id) {
          // pacchetto Stripe: la funzione annulla anche la fattura su Stripe
          try { await invokeFn('annual-package', { action: 'cancel', package_id: open.id, note: note }); }
          catch (e) { toast(errText(e), true); close.disabled = false; return; }
        } else {
          var x = await sb.rpc('package_cancel', { p_id: open.id, p_note: note });
          if (x.error) { toast(errText(x.error), true); close.disabled = false; return; }
        }
        await afterPackageChange(open.status === 'in_attesa' ? 'Pacchetto annullato' : 'Pacchetto chiuso');
      });
      body.appendChild(el('div', { class: 'adm-actions' }, [close]));
    } else {
      var rate = Number(c.monthly_rate || 0), months = st.package_paid_months + st.package_gift_months;
      var base = Number(c.package_price || 0), tot = base + bollo(base);
      sum.appendChild(badge('Nessun pacchetto aperto', 'muted'));
      if (!isGift(c)) body.appendChild(el('p', { class: 'adm-muted', text: 'Prezzo del pacchetto: ' + euro(base) + ' invece di ' + euro(rate * months) +
        ' (' + months + ' canoni da ' + euro(rate) + ')' + (bollo(base) ? ' + 2,00 € di bollo = ' + euro(tot) : '') +
        '. Copre ' + months + ' canoni' + (c.paid_until ? ', dal giorno dopo il ' + fmtDate(c.paid_until) : '') + '.' }));
      var why = !st.package_enabled ? 'Il pacchetto annuale è disattivato nelle impostazioni.'
        : c.subscription_status === 'scaduto' ? 'L\'abbonamento è scaduto.'
        : isGift(c) ? 'Sito in regalo: niente pacchetto annuale.'
        : noMethod(c) ? 'Scegli prima il metodo di pagamento nella scheda Dati: Stripe (fattura del pacchetto) un bonifico (ordinario o istantaneo) o i contanti, da segnare qui.' : '';
      if (why) { body.appendChild(el('p', { class: 'adm-hint', text: why })); }
      else if (isStripe(c)) {
        // Stripe: fattura del pacchetto inviata per email, il credito scala i canoni dell'abbonamento
        body.appendChild(el('p', { class: 'adm-hint', text: c.stripe_customer_id
          ? 'Stripe manda al cliente una fattura da ' + euro(tot) + ' da pagare con carta o SEPA entro 7 giorni.'
          : 'Il cliente non è ancora su Stripe: viene creato ora (serve l\'email nella scheda Dati). Dopo il pagamento mandagli il «Link di pagamento Stripe»: i canoni saranno da 0 € finché dura il credito.' }));
        var mk = el('button', { class: 'pill pill--solid', type: 'button', text: 'Crea la fattura Stripe del pacchetto' });
        mk.addEventListener('click', async function () {
          if (!confirm('Creare e mandare a ' + c.business_name + ' la fattura Stripe del pacchetto annuale (' + euro(tot) + ')?')) return;
          mk.disabled = true;
          try {
            var d = await invokeFn('annual-package', { action: 'create', client_id: c.id });
            await afterPackageChange(d.emailed ? 'Fattura del pacchetto inviata per email' : 'Fattura creata: manda il link al cliente');
          } catch (e) { toast(errText(e), true); mk.disabled = false; }
        });
        body.appendChild(el('div', { class: 'adm-actions' }, [mk]));
      }
      else {
        var amt = el('input', { class: 'adm-input', id: 'kAmount', type: 'number', min: '0', step: '0.01' }); amt.value = tot.toFixed(2);
        var day = el('input', { class: 'adm-input', id: 'kDate', type: 'date' }); day.value = todayIso();
        var start = el('input', { class: 'adm-input', id: 'kStart', type: 'date' }); start.value = todayIso();
        var how = el('select', { class: 'adm-input', id: 'kMethod' }, [
          el('option', { value: 'bonifico', text: 'Bonifico (ordinario, istantaneo o periodico)' }),
          el('option', { value: 'contanti', text: 'Contanti' })
        ]);
        how.value = isCash(c) ? 'contanti' : 'bonifico';
        var save = el('button', { class: 'pill pill--solid', type: 'submit', text: 'Segna il pacchetto come pagato' });
        var form = el('form', { class: 'adm-inline-form', novalidate: 'novalidate' }, [
          el('strong', { text: 'Pagamento del pacchetto ricevuto' }),
          el('div', { class: 'adm-grid' }, [
            el('div', { class: 'field' }, [el('label', { for: 'kMethod', text: 'Pagato con' }), how]),
            el('div', { class: 'field' }, [el('label', { for: 'kAmount', text: 'Importo ricevuto (€)' }), amt]),
            el('div', { class: 'field' }, [el('label', { for: 'kDate', text: 'Ricevuto il' }), day]),
            c.billing_anchor ? null : el('div', { class: 'field' }, [el('label', { for: 'kStart', text: 'Il servizio parte dal' }), start])
          ]),
          el('p', { class: 'adm-hint', text: isCash(c) ? 'Contanti: solo sotto i 5.000 €. Emetti la fattura indicando il pagamento in contanti e consegnagliela.'
            : c.transfer_kind === 'periodico' || !c.transfer_kind
            ? 'Dopo aver salvato, scrivi al cliente di sospendere il bonifico periodico per ' + months + ' mesi.'
            : 'Va bene un bonifico ordinario o istantaneo con la causale del cliente. Il pacchetto copre ' + months + ' mesi.' }),
          save
        ]);
        form.addEventListener('submit', async function (ev) {
          ev.preventDefault();
          if (!amt.value || Number(amt.value) <= 0 || !day.value) { toast('Scrivi importo e data del pagamento', true); return; }
          if (how.value === 'contanti' && Number(amt.value) >= 5000) { toast('In contanti solo sotto i 5.000 €: serve un bonifico.', true); return; }
          if (!confirm('Segnare il pacchetto annuale di ' + c.business_name + ' come pagato ' + (how.value === 'contanti' ? 'in contanti' : 'con bonifico') +
            ' (' + euro(Number(amt.value)) + ')?' + (how.value === 'contanti' ? '\n\nRicordati la fattura con pagamento in contanti.' : ''))) return;
          save.disabled = true;
          var x = await sb.rpc('record_package_transfer', { p_client_id: c.id, p_amount: Number(amt.value), p_received_on: day.value,
            p_starts_on: c.billing_anchor ? null : (start.value || day.value), p_note: null, p_method: how.value });
          if (x.error) { toast(errText(x.error), true); save.disabled = false; return; }
          await afterPackageChange('Pacchetto registrato: copre dal ' + fmtDate(x.data.covers_from) + ' al ' + fmtDate(x.data.covers_to));
        });
        body.appendChild(form);
      }
    }

    if (!r.data.length) list.appendChild(el('li', { class: 'adm-muted', text: 'Nessun pacchetto.' }));
    r.data.forEach(function (p) {
      list.appendChild(el('li', { class: 'adm-log__item' }, [
        el('div', { class: 'adm-log__meta' }, [badge(LABEL.pkg[p.status], TONE.pkg[p.status]), el('time', { text: fmtDate(p.paid_at || p.created_at) }),
          el('span', { text: euro(p.amount_cents / 100) })]),
        el('div', { class: 'adm-log__row' }, [
          el('div', null, [el('strong', { text: p.paid_months + ' + ' + p.gift_months + ' canoni' }),
            el('p', { class: 'adm-muted', text: 'Mesi usati: ' + p.months_used + ' di ' + (p.paid_months + p.gift_months) }),
            p.note ? el('p', { class: 'adm-muted', text: p.note }) : null])
        ])
      ]));
    });
  }

  // aggiornamento da solo: pagamenti Stripe, richieste dei clienti e ritardi arrivano anche a pagina aperta.
  // Quando torni sulla scheda del browser (se è passato almeno un minuto) e ogni 2 minuti mentre la guardi.
  // Ricarica elenco, card e intestazione del cliente aperto, non i campi che stai scrivendo.
  var lastRefresh = Date.now();
  async function autoRefresh() {
    if (document.hidden || $('#viewApp').hidden || Date.now() - lastRefresh < 60000) return;
    lastRefresh = Date.now();
    try { await refreshAll(); } catch (e) { /* riprova al prossimo giro */ }
    // ticket del cliente aperto (risposte alle stime), se non stai scrivendo nel registro ore
    var tl = $('#clientTicketList');
    var typing = tl.contains(document.activeElement) || Array.prototype.some.call(
      tl.querySelectorAll('input[aria-label="Minuti di lavoro"], input[aria-label="Cosa hai fatto"]'), function (i) { return i.value; });
    if (state.current && !tl.closest('.adm-sub').hidden && !typing) loadClientTickets();
  }
  document.addEventListener('visibilitychange', autoRefresh);
  window.addEventListener('focus', autoRefresh);
  setInterval(autoRefresh, 120000);

  sb.auth.onAuthStateChange(function (event) { if (event === 'SIGNED_OUT') show('#viewLogin'); });
  boot().catch(function (e) { show('#viewLogin'); loginError(errText(e)); });
})();
