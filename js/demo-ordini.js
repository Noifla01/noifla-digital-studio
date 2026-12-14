/* Demo «ordini online e comande»: tutto nel browser, niente server.
   Gli ordini si salvano in localStorage così sito e cucina restano allineati anche ricaricando la pagina. */
(function () {
  'use strict';

  const STORE = 'noifla_demo_ordini_v1';
  const FEE = 2.5;          // costo consegna
  const MIN_DELIVERY = 15;  // ordine minimo per la consegna

  // menu inventato
  const MENU = [
    { cat: 'Antipasti', items: [
      { id: 'a1', name: 'Tagliere romagnolo', desc: 'Salumi locali, squacquerone, piadina calda.', price: 14, all: 'glutine, latte' },
      { id: 'a2', name: 'Crescioni misti', desc: 'Tre crescioni: erbe, patate e salsiccia, pomodoro e mozzarella.', price: 9, all: 'glutine, latte' },
      { id: 'a3', name: 'Polpette al sugo', desc: 'Manzo e mortadella, sugo di pomodoro, pane per la scarpetta.', price: 8.5, all: 'glutine, uova, latte' }
    ] },
    { cat: 'Primi', items: [
      { id: 'p1', name: 'Cappelletti al ragù', desc: 'Pasta fatta a mano, ripieno di formaggi, ragù della casa.', price: 13, all: 'glutine, uova, latte, sedano' },
      { id: 'p2', name: 'Strozzapreti salsiccia e radicchio', desc: 'Con una spolverata di formaggio di fossa.', price: 12, all: 'glutine, latte' },
      { id: 'p3', name: 'Passatelli asciutti', desc: 'Burro, salvia e scaglie di parmigiano.', price: 12.5, all: 'glutine, uova, latte' }
    ] },
    { cat: 'Secondi', items: [
      { id: 's1', name: 'Grigliata mista', desc: 'Salsiccia, castrato, pancetta e patate al forno.', price: 18, all: 'nessuno' },
      { id: 's2', name: 'Seppie con piselli', desc: 'In umido, con pane abbrustolito.', price: 16, all: 'molluschi, glutine' }
    ] },
    { cat: 'Piadine', items: [
      { id: 'd1', name: 'Piadina crudo e squacquerone', desc: 'Con rucola.', price: 7.5, all: 'glutine, latte' },
      { id: 'd2', name: 'Piadina salsiccia e cipolla', desc: 'Cipolla stufata dolce.', price: 8, all: 'glutine' },
      { id: 'd3', name: 'Piadina vegetariana', desc: 'Verdure grigliate e formaggio morbido.', price: 7.5, all: 'glutine, latte' }
    ] },
    { cat: 'Dolci', items: [
      { id: 'c1', name: 'Zuppa inglese', desc: 'Crema, cioccolato e alchermes.', price: 6, all: 'glutine, uova, latte' },
      { id: 'c2', name: 'Ciambella e Albana', desc: 'Una fetta di ciambella e un bicchiere di vino dolce.', price: 6.5, all: 'glutine, uova, latte, solfiti' }
    ] },
    { cat: 'Bevande', items: [
      { id: 'b1', name: 'Sangiovese della casa', desc: 'Bottiglia da 0,75 l.', price: 14, all: 'solfiti' },
      { id: 'b2', name: 'Acqua naturale o frizzante', desc: 'Bottiglia da 0,75 l.', price: 2.5, all: 'nessuno' },
      { id: 'b3', name: 'Birra artigianale', desc: 'Bionda, 0,33 l.', price: 5, all: 'glutine' }
    ] }
  ];
  const ITEMS = {};
  MENU.forEach(c => c.items.forEach(i => { ITEMS[i.id] = i; }));

  const SLOTS = ['19:00', '19:15', '19:30', '19:45', '20:00', '20:15', '20:30', '20:45', '21:00', '21:15', '21:30', '21:45'];
  const FULL = ['20:00', '20:15']; // fasce già piene, per far vedere che si possono bloccare

  const STATES = {
    nuovo: 'Nuovo',
    preparazione: 'In preparazione',
    pronto: 'Pronto',
    chiuso: 'Chiuso',
    rifiutato: 'Rifiutato'
  };

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const euro = n => n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hhmm = d => d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

  // ---------- stato ----------
  let db = load();
  const cart = new Map();
  let currentCat = MENU[0].cat;
  let filter = 'attivi';
  let myOrder = null;   // numero dell'ultimo ordine fatto dal «sito»
  let freshN = null;    // ordine appena arrivato, per l'animazione

  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE));
      if (d && Array.isArray(d.orders)) return d;
    } catch (e) { /* dati rovinati: si riparte */ }
    return { next: 1, orders: [] };
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(db)); } catch (e) { /* modalità privata: va bene lo stesso */ }
  }

  // ---------- menu ----------
  function renderCats() {
    $('#menuCats').innerHTML = MENU.map(c =>
      `<button class="cat" type="button" role="tab" aria-selected="${c.cat === currentCat}" tabindex="${c.cat === currentCat ? 0 : -1}" data-cat="${esc(c.cat)}">${esc(c.cat)}</button>`
    ).join('');
  }
  function renderMenu() {
    const cat = MENU.find(c => c.cat === currentCat);
    $('#menuList').innerHTML = cat.items.map(i => {
      const q = cart.get(i.id) || 0;
      const ctrl = q
        ? `<span class="qty" role="group" aria-label="Quantità di ${esc(i.name)}">
             <button class="qty__btn" type="button" data-dec="${i.id}" aria-label="Togli uno">−</button>
             <span class="qty__n">${q}</span>
             <button class="qty__btn" type="button" data-inc="${i.id}" aria-label="Aggiungi uno">+</button>
           </span>`
        : `<button class="add" type="button" data-inc="${i.id}" aria-label="Aggiungi ${esc(i.name)}">Aggiungi</button>`;
      return `<article class="dish">
        <h3 class="dish__name">${esc(i.name)}</h3>
        <p class="dish__desc">${esc(i.desc)}</p>
        <p class="dish__allergens">Allergeni: ${esc(i.all)}</p>
        <div class="dish__side"><span class="dish__price">${euro(i.price)}</span>${ctrl}</div>
      </article>`;
    }).join('');
  }
  function cartCount() { let n = 0; cart.forEach(q => { n += q; }); return n; }
  function cartSubtotal() { let t = 0; cart.forEach((q, id) => { t += ITEMS[id].price * q; }); return t; }
  function renderCart() {
    const n = cartCount();
    $('#cartBar').hidden = !(n && !$('#menuView').hidden);
    $('#cartQty').textContent = n;
    $('#cartTotal').textContent = euro(cartSubtotal());
  }
  function selectCat(cat, focus) {
    currentCat = cat;
    renderCats(); renderMenu();
    $('#siteBody').scrollTop = 0;
    if (focus) $(`[data-cat="${CSS.escape(cat)}"]`).focus();
  }

  $('#menuCats').addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (b) selectCat(b.dataset.cat, false);
  });
  $('#menuCats').addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = MENU.findIndex(c => c.cat === currentCat);
    const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + MENU.length) % MENU.length;
    selectCat(MENU[j].cat, true);
  });
  $('#menuList').addEventListener('click', e => {
    const b = e.target.closest('[data-inc], [data-dec]');
    if (!b) return;
    const inc = b.hasAttribute('data-inc');
    const id = inc ? b.dataset.inc : b.dataset.dec;
    const q = (cart.get(id) || 0) + (inc ? 1 : -1);
    if (q > 0) cart.set(id, q); else cart.delete(id);
    renderMenu(); renderCart();
    // il fuoco resta sul piatto appena toccato
    const again = $(`[data-${!inc && q > 0 ? 'dec' : 'inc'}="${id}"]`, $('#menuList'));
    if (again) again.focus();
  });

  // ---------- checkout ----------
  const form = $('#checkoutView');
  function showView(v) {
    $('#menuView').hidden = v !== 'menu';
    form.hidden = v !== 'checkout';
    $('#doneView').hidden = v !== 'done';
    $('#siteBody').scrollTop = 0;
    renderCart();
  }
  function tipo() { return form.elements.tipo.value; }
  function renderSlots() {
    const first = SLOTS.find(s => !FULL.includes(s));
    $('#slots').innerHTML = SLOTS.map(s => {
      const full = FULL.includes(s);
      return `<label class="seg__opt"><input type="radio" name="ora" value="${s}"${full ? ' disabled' : ''}${s === first ? ' checked' : ''}><span>${s}</span></label>`;
    }).join('');
  }
  function renderSum() {
    const sub = cartSubtotal();
    const fee = tipo() === 'consegna' ? FEE : 0;
    const rows = [];
    cart.forEach((q, id) => rows.push(`<div class="sum__row"><span>${q} × ${esc(ITEMS[id].name)}</span><span>${euro(ITEMS[id].price * q)}</span></div>`));
    if (fee) rows.push(`<div class="sum__row sum__row--muted"><span>Consegna</span><span>${euro(fee)}</span></div>`);
    rows.push(`<div class="sum__row sum__row--total"><span>Totale</span><span>${euro(sub + fee)}</span></div>`);
    $('#sumBox').innerHTML = rows.join('');
    const under = tipo() === 'consegna' && sub < MIN_DELIVERY;
    $('#errMin').classList.toggle('is-on', under);
    const btn = $('#placeOrder');
    btn.disabled = under;
    btn.textContent = online() ? `Paga ${euro(sub + fee)}` : 'Invia l’ordine';
  }
  function online() { return form.elements.pagamento.value === 'online'; }
  let declined = false;
  function setStatus(kind, text) {
    const el = $('#payStatus');
    el.className = 'pay__status' + (kind ? ' is-' + kind : '');
    el.textContent = text || '';
  }
  function syncPay() {
    $('#payBox').hidden = !online();
    setStatus('', '');
    renderSum();
  }
  $('#payDecline').addEventListener('click', e => {
    declined = !declined;
    e.currentTarget.setAttribute('aria-pressed', String(declined));
    e.currentTarget.textContent = declined ? 'Torna alla carta che funziona' : 'Prova con una carta rifiutata';
    $('#payNum').value = declined ? '4000 0000 0000 0002' : '4242 4242 4242 4242';
    setStatus('', '');
  });
  function syncType() {
    $('#addrField').hidden = tipo() !== 'consegna';
    renderSum();
  }

  $('#openCheckout').addEventListener('click', () => {
    showView('checkout'); renderSlots(); syncType(); syncPay();
    const t = $('.checkout__title');
    t.setAttribute('tabindex', '-1');
    t.focus();
  });
  $('#backToMenu').addEventListener('click', () => { showView('menu'); renderMenu(); });
  form.addEventListener('change', e => {
    if (e.target.name === 'tipo') syncType();
    if (e.target.name === 'pagamento') syncPay();
  });
  form.addEventListener('input', e => {
    const wrap = e.target.closest('.field--two > div') || e.target.closest('.field');
    if (wrap) wrap.classList.remove('is-invalid');
    e.target.removeAttribute('aria-invalid');
  });

  form.addEventListener('submit', e => {
    e.preventDefault();
    let bad = null;
    const need = [['#fName', v => v.trim().length > 1], ['#fTel', v => v.replace(/\D/g, '').length >= 6]];
    if (tipo() === 'consegna') need.unshift(['#fAddr', v => v.trim().length > 3]);
    need.forEach(([sel, ok]) => {
      const el = $(sel);
      const wrap = el.closest('.field--two > div') || el.closest('.field');
      const good = ok(el.value);
      wrap.classList.toggle('is-invalid', !good);
      if (good) el.removeAttribute('aria-invalid'); else el.setAttribute('aria-invalid', 'true');
      if (!good && !bad) bad = el;
    });
    if (bad) { bad.focus(); return; }
    if (!cartCount()) { showView('menu'); return; }

    const btn = $('#placeOrder');
    btn.disabled = true;
    if (!online()) { btn.textContent = 'Invio in corso…'; setTimeout(placeOrder, 650); return; }
    btn.textContent = 'Pagamento in corso…';
    setStatus('wait', 'Verifica con la banca…');
    setTimeout(() => {
      if (declined) {
        setStatus('err', 'La banca ha rifiutato il pagamento. Prova con un’altra carta: l’ordine non è stato inviato.');
        renderSum();
        return;
      }
      setStatus('ok', 'Pagamento riuscito.');
      setTimeout(placeOrder, 600);
    }, 1400);
  });

  function placeOrder() {
    const btn = $('#placeOrder');
    {
      const o = makeOrder({
        nome: $('#fName').value.trim(),
        tel: $('#fTel').value.trim(),
        tipo: tipo(),
        indirizzo: tipo() === 'consegna' ? $('#fAddr').value.trim() : '',
        ora: (form.elements.ora && form.elements.ora.value) || SLOTS[0],
        note: $('#fNote').value.trim(),
        pagamento: form.elements.pagamento.value,
        items: Array.from(cart, ([id, q]) => ({ name: ITEMS[id].name, q, price: ITEMS[id].price }))
      });
      myOrder = o.n;
      cart.clear();
      form.reset();
      btn.disabled = false;
      declined = false;
      $('#payDecline').setAttribute('aria-pressed', 'false');
      $('#payDecline').textContent = 'Prova con una carta rifiutata';
      $('#payNum').value = '4242 4242 4242 4242';
      setStatus('', '');
      $('#doneTitle').textContent = o.pagamento === 'online'
        ? `Grazie ${o.nome.split(' ')[0]}, hai pagato ${euro(o.totale)} e l’ordine ${o.n} è arrivato in cucina.`
        : `Grazie ${o.nome.split(' ')[0]}, l’ordine ${o.n} è arrivato in cucina.`;
      showView('done');
      arrived(o);
      $('#doneView').focus();
    }
  }

  $('#newOrder').addEventListener('click', () => { showView('menu'); renderMenu(); });

  function renderTrack() {
    if (myOrder == null) return;
    const o = db.orders.find(x => x.n === myOrder);
    if (!o) return;
    const steps = ['nuovo', 'preparazione', 'pronto', 'chiuso'];
    const at = steps.indexOf(o.stato);
    const no = o.stato === 'rifiutato';
    $$('#track li').forEach((li, i) => {
      li.classList.toggle('is-done', !no && (i < at || o.stato === 'chiuso'));
      li.classList.toggle('is-now', !no && i === at && o.stato !== 'chiuso');
      li.classList.toggle('is-off', no && i > 0);
    });
    $('#trackReady').textContent = o.tipo === 'consegna' ? 'Partito per la consegna' : 'Pronto da ritirare';
    $('#trackClosed').textContent = o.tipo === 'consegna' ? 'Consegnato' : 'Ritirato';
    const msg = {
      nuovo: 'Ora passa alla cucina e accettalo: qui vedrai l’ordine avanzare, come lo vedrebbe il cliente sul telefono.',
      preparazione: `Accettato: sarà pronto per le ${o.ora}.`,
      pronto: o.tipo === 'consegna' ? 'Il fattorino è partito.' : 'L’ordine ti aspetta al bancone.',
      chiuso: 'Ordine completato. Buon appetito!',
      rifiutato: 'La cucina non può accettare l’ordine. Nella versione vera il cliente viene avvisato e, se aveva pagato, rimborsato.'
    };
    $('#doneText').textContent = msg[o.stato];
  }

  // ---------- ordini ----------
  function makeOrder(data) {
    const sub = data.items.reduce((t, i) => t + i.price * i.q, 0);
    const fee = data.tipo === 'consegna' ? FEE : 0;
    const o = Object.assign({}, data, { n: db.next++, fee, totale: sub + fee, stato: 'nuovo', ricevuto: hhmm(new Date()) });
    db.orders.unshift(o);
    save();
    return o;
  }

  const NAMES = ['Giulia Bassi', 'Marco Venturi', 'Elena Casadei', 'Luca Fabbri', 'Sara Montanari', 'Davide Bertozzi', 'Chiara Ricci'];
  const STREETS = ['Via Cavour 18', 'Viale Farini 4', 'Via di Roma 112', 'Via Maggiore 37'];
  const NOTES = ['', '', 'Senza cipolla, grazie', 'Citofono 2B', 'Piadina ben cotta'];
  const pick = a => a[Math.floor(Math.random() * a.length)];

  function simulate() {
    const ids = Object.keys(ITEMS);
    const items = [];
    const k = 2 + Math.floor(Math.random() * 3);
    while (items.length < k) {
      const it = ITEMS[pick(ids)];
      if (!items.some(x => x.name === it.name)) items.push({ name: it.name, q: 1 + Math.floor(Math.random() * 2), price: it.price });
    }
    const del = Math.random() < 0.45;
    const o = makeOrder({
      nome: pick(NAMES),
      tel: '333 ' + String(1000000 + Math.floor(Math.random() * 8999999)).replace(/(\d{3})(\d{4})/, '$1 $2'),
      tipo: del ? 'consegna' : 'ritiro',
      indirizzo: del ? pick(STREETS) + ', Ravenna' : '',
      ora: pick(SLOTS.filter(s => !FULL.includes(s))),
      note: pick(NOTES),
      pagamento: Math.random() < 0.6 ? 'online' : 'locale',
      items
    });
    arrived(o);
  }

  function arrived(o) {
    freshN = o.n;
    filter = 'attivi';
    renderKitchen();
    chime();
    $('#kitchenLive').textContent = `Nuovo ordine ${o.n} da ${o.nome}.`;
  }

  // un «ding» discreto quando arriva un ordine, come in cucina
  let ac = null;
  function chime() {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const t = ac.currentTime;
      [880, 1320].forEach((f, i) => {
        const osc = ac.createOscillator();
        const g = ac.createGain();
        const s = t + i * 0.14;
        osc.type = 'sine'; osc.frequency.value = f;
        g.gain.setValueAtTime(0.0001, s);
        g.gain.exponentialRampToValueAtTime(0.08, s + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, s + 0.35);
        osc.connect(g).connect(ac.destination);
        osc.start(s); osc.stop(s + 0.4);
      });
    } catch (e) { /* senza audio va bene lo stesso */ }
  }

  // ---------- cucina ----------
  const ACTIVE = ['nuovo', 'preparazione', 'pronto'];
  function renderKitchen() {
    const act = db.orders.filter(o => ACTIVE.includes(o.stato));
    const closed = db.orders.filter(o => !ACTIVE.includes(o.stato));
    $('#cntAttivi').textContent = act.length;
    $('#cntChiusi').textContent = closed.length;
    $$('[data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === filter)));

    const list = filter === 'attivi'
      ? act.slice().sort((a, b) => ACTIVE.indexOf(a.stato) - ACTIVE.indexOf(b.stato) || a.ora.localeCompare(b.ora) || a.n - b.n)
      : closed;
    $('#queue').innerHTML = list.map(orderCard).join('');
    const empty = $('#queueEmpty');
    empty.hidden = list.length > 0;
    $('.empty__title', empty).textContent = filter === 'attivi' ? 'Nessun ordine da fare.' : 'Nessun ordine chiuso.';
    $('.empty__text', empty).textContent = filter === 'attivi'
      ? 'Ordina dal sito del ristorante, oppure usa «Simula un ordine», e lo vedi arrivare qui.'
      : 'Gli ordini ritirati, consegnati o rifiutati finiscono qui.';

    const nuovi = db.orders.filter(o => o.stato === 'nuovo').length;
    const badge = $('#kitchenBadge');
    badge.hidden = !nuovi;
    badge.textContent = nuovi;
    freshN = null;
    renderTrack();
  }

  function orderCard(o) {
    const pay = o.pagamento === 'online' ? 'pagato online' : (o.tipo === 'consegna' ? 'da pagare alla consegna' : 'da pagare al ritiro');
    const items = o.items.map(i => `<li><span class="q">${i.q}×</span><span>${esc(i.name)}</span></li>`).join('');
    let actions = '';
    if (o.stato === 'nuovo') {
      actions = `<button class="btn btn--primary btn--sm" type="button" data-act="accetta" data-n="${o.n}">Accetta</button>
                 <button class="btn btn--danger btn--sm" type="button" data-act="rifiuta" data-n="${o.n}">Rifiuta</button>`;
    } else if (o.stato === 'preparazione') {
      actions = `<button class="btn btn--primary btn--sm" type="button" data-act="pronto" data-n="${o.n}">${o.tipo === 'consegna' ? 'Pronto, parte il fattorino' : 'Pronto da ritirare'}</button>
                 <button class="btn btn--ghost btn--sm" type="button" data-act="stampa" data-n="${o.n}">Ristampa la comanda</button>`;
    } else if (o.stato === 'pronto') {
      actions = `<button class="btn btn--primary btn--sm" type="button" data-act="chiudi" data-n="${o.n}">${o.tipo === 'consegna' ? 'Consegnato' : 'Ritirato'}</button>`;
    }
    return `<li class="order order--${o.stato}${o.n === freshN ? ' is-fresh' : ''}">
      <div class="order__top">
        <span class="order__n">Ordine ${o.n}</span>
        <span class="order__who">${esc(o.nome)}</span>
        <span class="order__state">${STATES[o.stato]}</span>
      </div>
      <div class="order__facts">
        <span>${o.tipo === 'consegna' ? 'Consegna' : 'Ritiro'} alle <b>${o.ora}</b></span>
        <span>Arrivato alle <b>${o.ricevuto}</b></span>
        <span>${esc(o.tel)}</span>
        ${o.indirizzo ? `<span>${esc(o.indirizzo)}</span>` : ''}
      </div>
      <ul class="order__items">${items}</ul>
      ${o.note ? `<p class="order__note">Nota: ${esc(o.note)}</p>` : ''}
      <div class="order__foot">
        <span class="order__total">${euro(o.totale)} <span>${pay}</span></span>
        ${actions ? `<div class="order__actions">${actions}</div>` : ''}
      </div>
    </li>`;
  }

  $('#queue').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const o = db.orders.find(x => x.n === Number(b.dataset.n));
    if (!o) return;
    const act = b.dataset.act;
    if (act === 'stampa') { printTicket(o); return; }
    if (act === 'accetta') { o.stato = 'preparazione'; if ($('#autoPrint').checked) printTicket(o); }
    else if (act === 'rifiuta') o.stato = 'rifiutato';
    else if (act === 'pronto') o.stato = 'pronto';
    else if (act === 'chiudi') o.stato = 'chiuso';
    save();
    renderKitchen();
    $('#kitchenLive').textContent = `Ordine ${o.n}: ${STATES[o.stato].toLowerCase()}.`;
    // il fuoco va sulla prossima azione dello stesso ordine, se c'è
    const next = $(`[data-n="${o.n}"]`, $('#queue'));
    if (next) next.focus();
  });

  $$('[data-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter; renderKitchen(); }));
  $('#simulate').addEventListener('click', simulate);

  // ---------- stampante ----------
  function printTicket(o) {
    const now = new Date();
    const rows = o.items.map(i => `<div class="ticket__row"><span class="q">${i.q}</span><span>${esc(i.name)}</span></div>`).join('');
    $('#paper').innerHTML = `<div class="ticket is-printing">
      <p class="ticket__h">Trattoria La Bozza</p>
      <p class="ticket__sub">Comanda del ${now.toLocaleDateString('it-IT')}, ${hhmm(now)}</p>
      <hr class="ticket__rule">
      <p class="ticket__big">Ordine ${o.n}</p>
      <p class="ticket__sub">${o.tipo === 'consegna' ? 'Consegna' : 'Ritiro'} alle ${o.ora}</p>
      <hr class="ticket__rule">
      ${rows}
      ${o.note ? `<p class="ticket__note">Nota: ${esc(o.note)}</p>` : ''}
      <hr class="ticket__rule">
      <p>${esc(o.nome)}</p>
      <p>${esc(o.tel)}</p>
      ${o.indirizzo ? `<p>${esc(o.indirizzo)}</p>` : ''}
      <hr class="ticket__rule">
      <p>Totale ${euro(o.totale)}</p>
      <p>${o.pagamento === 'online' ? 'Già pagato online' : 'Da incassare'}</p>
    </div>`;
  }

  // ---------- interruttore sito / cucina (telefono) ----------
  $$('.switch__opt').forEach(b => b.addEventListener('click', () => {
    $('#stage').dataset.view = b.dataset.view;
    $$('.switch__opt').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    window.scrollTo({ top: $('#stage').getBoundingClientRect().top + window.scrollY - 70, behavior: 'smooth' });
  }));

  // ---------- ricomincia ----------
  $$('[data-reset]').forEach(r => r.addEventListener('click', () => {
    db = { next: 1, orders: [] };
    save();
    cart.clear(); myOrder = null; filter = 'attivi';
    form.reset();
    $('#paper').innerHTML = '<p class="printer__idle">Accetta un ordine e la comanda esce qui.</p>';
    selectCat(MENU[0].cat, false);
    showView('menu');
    renderKitchen();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));

  // ---------- avvio ----------
  renderCats();
  renderMenu();
  renderCart();
  renderKitchen();
})();
