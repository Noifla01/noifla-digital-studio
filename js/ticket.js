/* Noifla Digital Studio — area clienti (ticket con link personale).
   Nessuna libreria: due chiamate alle funzioni del database (client_portal e
   client_portal_create_ticket) con la chiave anon. Il database restituisce solo
   i dati del cliente a cui appartiene il codice nel link. */
(function () {
  'use strict';

  var cfg = window.NOIFLA_SUPABASE || {};
  var $ = function (s) { return document.querySelector(s); };
  var token = new URLSearchParams(location.search).get('t') || '';

  var STATUS = { aperto: ['Ricevuta', 'info'], in_lavorazione: ['In lavorazione', 'warn'], completato: ['Completata', 'ok'], rifiutato_extra: ['Da preventivare', 'muted'] };
  var CAT = { modifica_inclusa: 'Modifica inclusa', extra_preventivo: 'Extra / preventivo', bug_assistenza: 'Assistenza' };
  var df = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  var data = null;
  var dfDay = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' });
  // le modifiche ripartono a ogni canone; senza pagamenti registrati valgono per il mese solare
  function periodText(d) {
    if (d.changes_period === 'canone' && d.changes_since) return 'dal ' + dfDay.format(new Date(d.changes_since));
    return d.changes_period === 'pagamento' && d.changes_since ? 'dal pagamento del ' + dfDay.format(new Date(d.changes_since)) : 'questo mese';
  }
  // date senza ora (AAAA-MM-GG): lette come giorno
  function dayText(v) { return dfDay.format(new Date(v + 'T12:00:00Z')); }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function badge(text, tone) { return el('span', 'adm-badge adm-badge--' + tone, text); }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 3500); }

  function rpc(fn, args) {
    return fetch(cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: { apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + cfg.supabaseAnonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(args)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) {
        if (!r.ok) { var e = new Error(body.message || 'Errore ' + r.status); e.invalid = /link non valido/.test(body.message || ''); throw e; }
        return body;
      });
    });
  }

  function invalid() { $('#tkLoading').hidden = true; $('#tkApp').hidden = true; $('#tkInvalid').hidden = false; }

  function render(d) {
    data = d;
    $('#tkLoading').hidden = true;
    $('#tkApp').hidden = false;
    $('#tkName').textContent = d.business_name;
    document.title = d.business_name + ' · Area clienti';
    var b = $('#tkBadges'); b.textContent = '';
    b.appendChild(badge(d.plan === 'piano_completo' ? 'Piano Completo' : 'Piano Base', 'info'));
    if (d.plan === 'piano_completo') {
      var used = d.changes_used, q = d.changes_quota;
      b.appendChild(badge('Modifiche incluse ' + periodText(d) + ': ' + used + '/' + q, used >= q ? 'bad' : used === q - 1 ? 'warn' : 'ok'));
    } else {
      b.appendChild(badge('Modifiche a parte: ' + rateText(d) + '/ora', 'muted'));
    }
    // canone: fino a quando è pagato e come paga (Stripe in automatico, oppure bonifico con la sua causale)
    var bl = d.billing || {};
    if (bl.paid_until) b.appendChild(badge('Pagato fino al ' + dayText(bl.paid_until), 'muted'));
    if (bl.method === 'bonifico' && bl.kind === 'contanti') {
      b.appendChild(badge('Pagamento in contanti (pacchetto annuale)', 'muted'));
    } else if (bl.method === 'bonifico') {
      if (bl.payment_ref) b.appendChild(badge('Causale del bonifico: ' + bl.payment_ref, 'muted'));
    } else if (bl.failed) {
      b.appendChild(badge('Ultimo pagamento non riuscito: controlla l’email di Stripe o scrivici', 'bad'));
    } else if (bl.method === 'stripe' && bl.paid_until) {
      b.appendChild(badge('Rinnovo automatico con Stripe', 'muted'));
    }
    $('#tkForm').hidden = !d.can_open;
    $('#tkClosed').hidden = d.can_open;
    updateQuotaNote();
    renderReferral(d.referral);
    renderPackage(d.package);
    renderRestyling(d.restyling);

    var list = $('#tkList'); list.textContent = '';
    if (!d.tickets.length) list.appendChild(el('li', 'adm-muted', 'Non hai ancora inviato richieste.'));
    d.tickets.forEach(function (t) {
      var st = STATUS[t.status] || [t.status, 'muted'];
      var li = el('li', 'adm-log__item');
      var meta = el('div', 'adm-log__meta');
      meta.appendChild(el('time', null, df.format(new Date(t.created_at))));
      meta.appendChild(badge(CAT[t.category] || t.category, 'muted'));
      if (t.closed_at) meta.appendChild(el('span', null, 'chiusa il ' + df.format(new Date(t.closed_at))));
      var row = el('div', 'adm-log__row');
      var txt = el('div');
      txt.appendChild(el('strong', null, t.title));
      if (t.description) txt.appendChild(el('p', 'adm-pre adm-muted', t.description));
      row.appendChild(txt);
      row.appendChild(badge(st[0], st[1]));
      li.appendChild(meta); li.appendChild(row);
      var work = workBlock(t, Number(d.hourly_rate));
      if (work) li.appendChild(work);
      list.appendChild(li);
    });
  }

  // stima da approvare e registro del lavoro svolto sulla richiesta
  function fmtMin(m) {
    m = Number(m) || 0;
    var h = Math.floor(m / 60), r = m % 60;
    return h ? h + ' h' + (r ? ' ' + r + ' min' : '') : r + ' min';
  }
  function eur(n) { return Number(n).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }); }
  function rateText(d) { var r = d && d.hourly_rate != null ? Number(d.hourly_rate) : 20; return r % 1 ? eur(r) : r + '€'; }
  function workBlock(t, rate) {
    var work = t.work || [], est = t.estimate, paid = t.category === 'extra_preventivo';
    if (!est && !work.length) return null;
    var box = el('div', 'adm-work');
    if (est) {
      var r = el('div', 'adm-work__row');
      var billEst = Math.max(15, Math.ceil(est.minutes / 15) * 15);
      r.appendChild(el('span', null, 'Stima: circa ' + fmtMin(est.minutes) + (paid ? ' (' + eur(billEst * rate / 60) + ')' : '')));
      if (est.status === 'proposta') {
        var ok = el('button', 'pill pill--sm pill--solid', 'Approva la stima');
        var no = el('button', 'pill pill--sm', 'Non approvo');
        ok.type = no.type = 'button';
        ok.onclick = function () { answerEstimate(t.id, true, ok, no); };
        no.onclick = function () {
          if (confirm('Non approvi la stima? Non iniziamo il lavoro: scrivici se vuoi cambiare qualcosa.')) answerEstimate(t.id, false, ok, no);
        };
        r.appendChild(ok); r.appendChild(no);
      } else if (est.status === 'approvata') {
        r.appendChild(badge('Approvata' + (est.answered_at ? ' il ' + dfDay.format(new Date(est.answered_at)) : ''), 'ok'));
      } else {
        r.appendChild(badge('Non approvata: scrivici se vuoi rivederla', 'muted'));
      }
      box.appendChild(r);
    }
    if (work.length) {
      var ul = el('ul', 'adm-work__list');
      work.forEach(function (x) {
        var li = el('li');
        li.appendChild(el('span', 'adm-muted', dayText(x.on)));
        li.appendChild(el('strong', null, fmtMin(x.minutes)));
        li.appendChild(el('span', null, x.note));
        ul.appendChild(li);
      });
      box.appendChild(el('span', 'adm-hint', 'Lavoro svolto'));
      box.appendChild(ul);
      var tot = el('div', 'adm-work__total');
      tot.appendChild(el('strong', null, 'Totale: ' + fmtMin(t.minutes)));
      if (paid && t.amount != null) {
        tot.appendChild(badge('Da pagare: ' + fmtMin(t.billable_minutes) + ' × ' + eur(rate) + '/ora = ' + eur(t.amount), 'info'));
        box.appendChild(tot);
        box.appendChild(el('p', 'adm-hint', 'Il tempo si conta a quarti d’ora, minimo 15 minuti.'));
      } else {
        tot.appendChild(badge('Incluso nel tuo piano', 'ok'));
        box.appendChild(tot);
      }
    }
    return box;
  }
  function answerEstimate(id, accept, a, b) {
    a.disabled = b.disabled = true;
    rpc('client_portal_answer_estimate', { p_token: token, p_ticket_id: id, p_accept: accept }).then(function (d) {
      render(d);
      toast(accept ? 'Stima approvata: iniziamo il lavoro. Grazie!' : 'Ricevuto: non iniziamo il lavoro.');
    }, function (e) {
      if (e.invalid) invalid(); else { toast(e.message); a.disabled = b.disabled = false; }
    });
  }

  // promo «Porta un amico»: codice personale e link da girare all'amico.
  // Il link punta al sito pubblico (non a questa pagina) e non contiene il codice dell'area clienti.
  function renderReferral(r) {
    var box = $('#tkRef');
    box.hidden = !(r && r.enabled && r.code);
    if (box.hidden) return;
    var link = new URL('./?amico=' + encodeURIComponent(r.code) + '#prezzi', location.href).href;
    $('#tkRefCode').textContent = r.code;
    var s = $('#tkRefStats'); s.textContent = '';
    s.appendChild(badge(r.friends + (r.friends === 1 ? ' amico presentato' : ' amici presentati'), r.friends ? 'ok' : 'muted'));
    if (r.months_applied) s.appendChild(badge(r.months_applied + (r.months_applied === 1 ? ' mese gratis ricevuto' : ' mesi gratis ricevuti'), 'ok'));
    if (r.pending) s.appendChild(badge(r.pending + (r.pending === 1 ? ' premio in arrivo' : ' premi in arrivo'), 'info'));
    var msg = 'Ciao! Per il sito della mia attività mi trovo bene con Noifla Digital Studio. Se lo fai anche tu, con il mio codice ' +
      r.code + ' abbiamo un mese gratis a testa: ' + link;
    $('#tkRefShare').href = 'https://wa.me/?text=' + encodeURIComponent(msg);
    $('#tkRefCopy').onclick = function () {
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(
        function () { toast('Link copiato: mandalo al tuo amico'); },
        function () { window.prompt('Copia questo link:', link); });
    };
  }

  // restyling incluso dopo 36 canoni: quanto manca, o l'invito a prenotarlo
  function renderRestyling(r) {
    var box = $('#tkRestyle');
    if (!box) return;
    var show = r && r.state !== 'fatto' && data && data.subscription_status !== 'scaduto';
    box.hidden = !show;
    if (!show) return;
    var text = $('#tkRestyleText'), act = $('#tkRestyleActions');
    act.textContent = '';
    if (r.state === 'disponibile' || r.state === 'rifiutato') {
      text.textContent = r.state === 'rifiutato'
        ? 'Il restyling incluso del sito resta disponibile: se cambi idea, scrivici e rinfreschiamo la grafica tenendo pagine e contenuti che hai già.'
        : 'Hai superato i ' + r.after + ' canoni: il restyling del sito è incluso. Rinfreschiamo la grafica tenendo pagine e contenuti che hai già.';
      var wa = el('a', 'pill pill--solid', 'Prenota il restyling su WhatsApp');
      wa.href = 'https://wa.me/393522230127?text=' + encodeURIComponent('Ciao Noifla! Sono ' + (data.business_name || 'un vostro cliente') +
        '. Vorrei prenotare il restyling incluso del sito.');
      wa.target = '_blank'; wa.rel = 'noopener';
      act.appendChild(wa);
    } else {
      text.textContent = 'Dopo ' + r.after + ' canoni il restyling del sito è incluso: grafica nuova, stesse pagine e contenuti. ' +
        (r.months_left === 1 ? 'Manca 1 canone.' : 'Mancano ' + r.months_left + ' canoni.');
    }
  }

  // pacchetto annuale a prezzo scontato: stato del pacchetto o proposta
  function renderPackage(p) {
    var box = $('#tkPkg'), text = $('#tkPkgText'), stats = $('#tkPkgStats'), act = $('#tkPkgActions');
    stats.textContent = ''; act.textContent = '';
    var total = p ? p.paid_months + p.gift_months : 0;
    box.hidden = !(p && (p.offer || p.status === 'in_attesa' || p.status === 'pagato' || p.status === 'attivo'));
    if (box.hidden) return;
    if (p.status === 'attivo') {
      text.textContent = p.paid_with === 'contanti'
        ? 'I tuoi canoni sono già pagati in contanti: fino alla fine del pacchetto non devi pagare nulla. Un mese prima ti avvisiamo per il rinnovo.'
        : p.method === 'stripe'
        ? 'I tuoi canoni sono già pagati: fino alla fine del pacchetto gli addebiti mensili sono da 0 €. Poi l’abbonamento riparte da solo, oppure rinnovi il pacchetto.'
        : 'I tuoi canoni sono già pagati: fino alla fine del pacchetto non devi fare bonifici. Un mese prima ti avvisiamo, così riattivi il bonifico periodico oppure rinnovi il pacchetto.';
      stats.appendChild(badge('Mese ' + p.months_used + ' di ' + p.months_total, 'ok'));
      stats.appendChild(badge((p.months_total - p.months_used) + ' mesi rimasti', 'muted'));
      if (p.ends_at) stats.appendChild(badge('Fino al ' + new Date(p.ends_at).toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' }), 'muted'));
    } else if (p.status === 'pagato') {
      text.textContent = 'Pagamento ricevuto, grazie! Stiamo attivando il pacchetto.';
    } else if (p.status === 'in_attesa') {
      text.textContent = 'Pacchetto in attesa del pagamento: ' + p.paid_months + ' canoni pagati in anticipo, ' + total + ' mesi di servizio.' +
        (p.invoice_url ? ' Puoi pagarlo con carta o addebito sul conto:' : '');
      if (p.invoice_url && /^https:\/\//.test(p.invoice_url)) {
        var pay = el('a', 'pill pill--solid', 'Paga il pacchetto');
        pay.href = p.invoice_url; pay.target = '_blank'; pay.rel = 'noopener noreferrer';
        act.appendChild(pay);
      }
    } else {
      var eur = function (n) { return Number(n).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }); };
      text.textContent = 'Paghi ' + total + ' mesi con un solo pagamento a prezzo scontato (carta, addebito sul conto, bonifico o contanti)' +
        (p.price && p.full_price ? ': ' + eur(p.price) + ' invece di ' + eur(p.full_price) : '') +
        '. Le modifiche incluse restano le stesse per ogni canone. Il pacchetto non è rimborsabile.';
      var wa = el('a', 'pill pill--solid', 'Lo voglio: scrivici su WhatsApp');
      wa.href = 'https://wa.me/393522230127?text=' + encodeURIComponent('Ciao Noifla! Sono ' + (data && data.business_name ? data.business_name : 'un vostro cliente') +
        '. Vorrei passare al pacchetto annuale.');
      wa.target = '_blank'; wa.rel = 'noopener';
      act.appendChild(wa);
    }
  }

  // avviso sotto la scelta del tipo: cosa succede a questa richiesta
  function updateQuotaNote() {
    var n = $('#tkQuotaNote'), kind = (document.querySelector('input[name="kind"]:checked') || {}).value;
    var msg = '';
    if (data && kind === 'modifica') {
      if (data.plan !== 'piano_completo') msg = 'Con il Piano Base le modifiche si pagano a parte, ' + rateText(data) + '/ora: prima di iniziare ti mandiamo una stima da approvare.';
      else if (data.changes_used >= data.changes_quota) msg = 'Hai già usato le ' + data.changes_quota + ' modifiche incluse ' + periodText(data) + ': questa verrà valutata come extra, ti avvisiamo prima di procedere. Il contatore riparte con il prossimo pagamento.';
    }
    if (kind === 'nuova_funzionalita') msg = 'Le nuove funzionalità non sono incluse nel piano: ti mandiamo un preventivo prima di iniziare.';
    n.textContent = msg; n.hidden = !msg;
  }
  Array.prototype.forEach.call(document.querySelectorAll('input[name="kind"]'), function (r) { r.addEventListener('change', updateQuotaNote); });

  // avvisa Noifla via email della nuova richiesta; se non riesce, l'avviso parte al prossimo invio
  function notifyNewTicket() {
    try {
      fetch(cfg.supabaseUrl.replace(/\/$/, '') + '/functions/v1/ticket-notify', {
        method: 'POST', keepalive: true,
        headers: { apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + cfg.supabaseAnonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token })
      }).catch(function () {});
    } catch (e) { /* nessun avviso: la richiesta è comunque salvata */ }
  }

  function formError(msg) { var e = $('#tkError'); e.textContent = msg || ''; e.hidden = !msg; }
  $('#tkForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    formError('');
    var title = $('#tkTitle').value.trim();
    if (title.length < 3) { formError('Scrivi un titolo di almeno 3 caratteri.'); $('#tkTitle').focus(); return; }
    var btn = $('#tkSubmit'); btn.disabled = true;
    rpc('client_portal_create_ticket', {
      p_token: token,
      p_kind: document.querySelector('input[name="kind"]:checked').value,
      p_title: title,
      p_description: $('#tkDesc').value.trim()
    }).then(function (d) {
      $('#tkTitle').value = ''; $('#tkDesc').value = '';
      render(d);
      toast('Richiesta inviata. Grazie!');
      notifyNewTicket();
    }, function (e) {
      if (e.invalid) invalid(); else formError(e.message);
    }).then(function () { btn.disabled = false; });
  });

  var configured = cfg.supabaseUrl && cfg.supabaseAnonKey && !/TUO-PROGETTO|INCOLLA/.test(cfg.supabaseUrl + cfg.supabaseAnonKey);
  if (!configured || !/^[0-9a-f]{64}$/.test(token)) { invalid(); return; }
  rpc('client_portal', { p_token: token }).then(render, function (e) {
    if (e.invalid) invalid();
    else { $('#tkLoading').textContent = 'Non riusciamo a caricare la pagina in questo momento. Riprova tra poco.'; }
  });
})();
