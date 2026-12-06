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

  var KIND = {
    nessun_sito: ['Senza sito né social', 'bad'],
    solo_social: ['Solo social', 'warn'],
    sito_vecchio: ['Sito vecchio', 'info']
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
  // il paese dall'indirizzo di Google («Via Roma, 1, 48121 Ravenna RA, Italia» → «Ravenna»)
  function town(p) {
    var parts = String(p.address || '').split(',').map(function (s) { return s.trim(); });
    var t = parts.length > 1 ? parts[parts.length - 2] : parts[0] || '';
    return t.replace(/\d{5}/, '').replace(/\s[A-Z]{2}$/, '').trim();
  }

  /* ---------- avvio ---------- */
  var configured = cfg.supabaseUrl && cfg.supabaseAnonKey && !/TUO-PROGETTO|INCOLLA/.test(cfg.supabaseUrl + cfg.supabaseAnonKey);
  if (!configured || !window.supabase) { show('#viewConfig'); return; }
  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });

  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { saved = {}; }
  var state = { rows: [], center: saved.center || null, radius: saved.radius || 10, zone: saved.zone || '', lastIds: saved.lastIds || [] };
  function persist() {
    localStorage.setItem(STORE, JSON.stringify({ center: state.center, radius: state.radius, zone: state.zone, lastIds: state.lastIds, query: $('#sQuery').value }));
  }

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
    $('#sRadius').value = String(state.radius);
    $('#sQuery').value = saved.query || '';
    show('#viewApp');
    await load();
  }
  $('#logoutBtn').addEventListener('click', async function () { await sb.auth.signOut(); location.href = 'admin.html'; });

  async function load() {
    var r = await sb.from('prospects').select('*').order('first_seen_at', { ascending: false }).limit(5000);
    if (r.error) { toast('Elenco non caricato: ' + r.error.message, true); return; }
    state.rows = r.data || [];
    render();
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

  $('#searchForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var zone = $('#sZone').value.trim(), query = $('#sQuery').value.trim(), radius = Number($('#sRadius').value);
    if (zone.length < 2) { toast('Scrivi la zona: città, paese o indirizzo.', true); $('#sZone').focus(); return; }
    if (query.length < 2) { toast('Scrivi che tipo di attività cercare.', true); $('#sQuery').focus(); return; }
    var btn = $('#searchBtn'), box = $('#searchResult');
    btn.disabled = true; box.hidden = true;
    try {
      if (!state.center || zone !== state.zone) {
        btn.textContent = 'Cerco la zona…';
        var g = await callFn({ action: 'geocode', query: zone });
        state.center = { lat: g.lat, lng: g.lng, label: g.label };
        state.zone = zone;
      }
      state.radius = radius;
      btn.textContent = 'Cerco e controllo i siti…';
      var res = await callFn({ action: 'search', lat: state.center.lat, lng: state.center.lng, radius_km: radius, query: query });
      state.lastIds = (res.prospects || []).map(function (p) { return p.id; });
      persist();
      var s = res.stats;
      box.textContent = '';
      box.appendChild(el('p', null, [
        el('strong', { text: s.tenute + (s.tenute === 1 ? ' attività da contattare' : ' attività da contattare') }),
        ' su ' + s.in_raggio + ' «' + res.query + '» entro ' + radius + ' km da ' + state.center.label + '. ' +
        (s.sito_ok ? 'Scartate ' + s.sito_ok + ' con un sito a posto. ' : '') +
        (s.non_controllati ? 'Scartate ' + s.non_controllati + ' con un sito che non si lascia controllare. ' : '') +
        (s.limite ? 'Google ne dà al massimo 60 per ricerca: per vederne altre riduci il raggio o cerca un tipo più preciso.' : '')
      ]));
      box.hidden = false;
      await load();
    } catch (e) {
      toast(e.message || 'Errore nella ricerca', true);
    } finally {
      btn.disabled = false; btn.textContent = 'Cerca su Google Maps';
    }
  });
  $('#sRadius').addEventListener('change', function () { state.radius = Number($('#sRadius').value); persist(); render(); });

  /* ---------- filtri ---------- */
  function group(p) {   // in quale dei tre criteri cade l'attività
    if (p.kind === 'nessun_sito') return p.has_social === true ? 'solo_social' : 'nessun_sito';
    return p.kind;
  }
  function dueToday(p) { return p.status === 'interessato_futuro' && p.follow_up_on && p.follow_up_on <= todayIso(); }
  function visible() {
    var text = $('#fText').value.trim().toLowerCase();
    var st = $('#fStatus').value;
    var kinds = $$('.fKind').filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    var near = $('#fNear').checked && state.center;
    var last = $('#fLast').checked;
    return state.rows.filter(function (p) {
      if (kinds.indexOf(group(p)) < 0) return false;
      if (st === 'aperte' && (p.status === 'non_interessato' || p.status === 'cliente')) return false;
      if (st === 'ricontattare' && !dueToday(p)) return false;
      if (['aperte', 'tutte', 'ricontattare'].indexOf(st) < 0 && p.status !== st) return false;
      if (last && state.lastIds.indexOf(p.id) < 0) return false;
      if (near && km(state.center, p) > state.radius) return false;
      if (text && [p.name, p.address, p.category, p.notes, p.phone].join(' ').toLowerCase().indexOf(text) < 0) return false;
      return true;
    }).sort(function (a, b) {
      // prima chi va ricontattato oggi, poi i più vicini
      var da = dueToday(a) ? 0 : 1, db = dueToday(b) ? 0 : 1;
      if (da !== db) return da - db;
      return state.center ? km(state.center, a) - km(state.center, b) : 0;
    });
  }
  ['#fText', '#fStatus', '#fNear', '#fLast'].forEach(function (s) { $(s).addEventListener('input', render); });
  $$('.fKind').forEach(function (c) { c.addEventListener('change', render); });

  /* ---------- elenco ---------- */
  function render() {
    var rows = state.rows;
    $('#stTodo').textContent = rows.filter(function (p) { return p.status === 'da_contattare'; }).length;
    $('#stDone').textContent = rows.filter(function (p) { return p.status !== 'da_contattare'; }).length;
    $('#stFollow').textContent = rows.filter(dueToday).length;
    $('#stNo').textContent = rows.filter(function (p) { return p.status === 'non_interessato'; }).length;

    var list = visible(), ul = $('#list');
    ul.textContent = '';
    $('#listCount').textContent = list.length + ' attività' +
      ($('#fNear').checked && state.center ? ' entro ' + state.radius + ' km da ' + state.center.label : '');
    if (!list.length) {
      ul.appendChild(el('li', { class: 'adm-empty', text: rows.length ? 'Nessuna attività con questi filtri.' : 'Ancora nessuna attività: fai una ricerca qui sopra.' }));
      return;
    }
    list.slice(0, 300).forEach(function (p) { ul.appendChild(card(p)); });
    if (list.length > 300) ul.appendChild(el('li', { class: 'adm-hint', text: 'Ne mostro 300: usa i filtri per vedere le altre.' }));
  }

  function card(p) {
    var li = el('li', { class: 'adm-log__item rc-item' + (dueToday(p) ? ' is-due' : '') });
    var g = group(p);
    var dist = state.center ? Math.round(km(state.center, p) * 10) / 10 : null;

    li.appendChild(el('div', { class: 'adm-log__row' }, [
      el('div', null, [
        el('strong', { class: 'rc-name', text: p.name }),
        el('span', { class: 'adm-sub-line', text: [p.category, p.address].filter(Boolean).join(' · ') })
      ]),
      el('div', { class: 'adm-badges rc-badges' }, [
        badge(KIND[g][0], KIND[g][1]),
        badge(STATUS[p.status][0], STATUS[p.status][1]),
        dueToday(p) ? badge('Da ricontattare', 'warn-strong') : null,
        dist != null ? badge(String(dist).replace('.', ',') + ' km', 'muted') : null,
        p.rating ? badge('★ ' + String(p.rating).replace('.', ',') + ' (' + (p.reviews || 0) + ')', 'muted') : null
      ])
    ]));

    if (p.site_issues && p.site_issues.length) li.appendChild(el('p', { class: 'rc-issues', text: p.site_issues.join(' · ') }));

    // contatti e link
    var links = el('div', { class: 'adm-actions rc-links' });
    if (p.phone) links.appendChild(el('a', { class: 'pill pill--sm', href: 'tel:' + p.phone.replace(/\s/g, ''), text: '☎ ' + p.phone }));
    var wa = mobile(p.phone);
    if (wa) links.appendChild(el('a', { class: 'pill pill--sm', href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener', text: 'WhatsApp' }));
    if (safeUrl(p.website)) links.appendChild(el('a', { class: 'pill pill--sm', href: p.website, target: '_blank', rel: 'noopener noreferrer', text: g === 'sito_vecchio' ? 'Apri il sito' : 'Apri la pagina' }));
    if (safeUrl(p.maps_url)) links.appendChild(el('a', { class: 'pill pill--sm', href: p.maps_url, target: '_blank', rel: 'noopener noreferrer', text: 'Google Maps' }));
    var q = encodeURIComponent(p.name + ' ' + town(p));
    links.appendChild(el('a', { class: 'pill pill--sm', href: 'https://www.google.com/search?q=' + q + '+instagram', target: '_blank', rel: 'noopener noreferrer', text: 'Cerca Instagram' }));
    links.appendChild(el('a', { class: 'pill pill--sm', href: 'https://www.google.com/search?q=' + q + '+facebook', target: '_blank', rel: 'noopener noreferrer', text: 'Cerca Facebook' }));
    li.appendChild(links);

    // stato del contatto, ricontatto e (per chi non ha un sito) social controllati a mano
    var st = el('select', { class: 'adm-input adm-input--auto adm-input--sm', 'aria-label': 'Stato di ' + p.name, 'data-tone': STATUS[p.status][1] });
    Object.keys(STATUS).forEach(function (k) { st.appendChild(el('option', { value: k, text: STATUS[k][0] })); });
    st.value = p.status;
    var when = el('input', { class: 'adm-input adm-input--auto adm-input--sm', type: 'date', 'aria-label': 'Ricontattare il', value: p.follow_up_on || '' });
    var whenWrap = el('label', { class: 'rc-when' }, ['Ricontattare il ', when]);
    whenWrap.hidden = p.status !== 'interessato_futuro';
    st.addEventListener('change', function () {
      var fu = null;
      if (st.value === 'interessato_futuro') {
        if (!when.value) { var d = new Date(); d.setMonth(d.getMonth() + 3); when.value = d.toISOString().slice(0, 10); }   // di solito dopo qualche mese
        fu = when.value;
      }
      setStatus(p, st.value, fu);
    });
    when.addEventListener('change', function () { setStatus(p, 'interessato_futuro', when.value || null); });
    var row = el('div', { class: 'adm-actions rc-status' }, [st, whenWrap]);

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
  async function setStatus(p, status, followUp) {
    var r = await sb.rpc('prospect_set_status', { p_id: p.id, p_status: status, p_follow_up: followUp });
    if (r.error) { toast('Non salvato: ' + r.error.message, true); return; }
    Object.assign(p, r.data);
    toast('Stato: ' + STATUS[p.status][0]);
    render();
  }

  boot();
})();
