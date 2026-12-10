/* Noifla Digital Studio — scelta veloce di anno e mese per i calendari del gestionale
   (Fatturato in admin.html, Appuntamenti in ricerca.html).
   Il titolo del mese diventa un pulsante: apre un pannello con 9 anni e i 12 mesi,
   così si salta subito al mese che serve senza le frecce. Il giorno si sceglie poi nella griglia del calendario.
   Uso: NoiflaCal.picker({ anchor: bottone, get: function () { return 'AAAA-MM'; }, pick: function (ym) { … } }) */
(function () {
  'use strict';

  var MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  var MONTHS_LONG = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (attrs[k] != null && attrs[k] !== false) n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) n.appendChild(c); });
    return n;
  }
  function thisMonth() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  }

  function picker(opts) {
    var btn = opts.anchor, pop = null, selYear = 0, first = 0;
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    btn.classList.add('ncal-trigger');

    function close(focus) {
      if (!pop) return;
      pop.remove(); pop = null;
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      if (focus) btn.focus();
    }
    function outside(ev) { if (pop && !pop.contains(ev.target) && ev.target !== btn && !btn.contains(ev.target)) close(false); }
    function onKey(ev) { if (ev.key === 'Escape') { ev.preventDefault(); close(true); } }

    function render() {
      var cur = opts.get(), now = thisMonth();
      pop.textContent = '';
      // anni: 9 per volta, con le frecce si passa ai 9 prima o dopo
      var head = el('div', { class: 'ncal-pop__head' }, [
        el('button', { type: 'button', class: 'pill pill--sm', 'aria-label': 'Anni precedenti', text: '‹' }),
        el('strong', { text: first + ' – ' + (first + 8) }),
        el('button', { type: 'button', class: 'pill pill--sm', 'aria-label': 'Anni successivi', text: '›' })
      ]);
      head.children[0].addEventListener('click', function () { first -= 9; render(); });
      head.children[2].addEventListener('click', function () { first += 9; render(); });
      var years = el('div', { class: 'ncal-pop__years', role: 'group', 'aria-label': 'Anno' });
      for (var y = first; y < first + 9; y++) {
        var yb = el('button', {
          type: 'button', text: String(y), 'aria-pressed': String(y === selYear),
          class: 'ncal-pop__cell' + (y === selYear ? ' is-sel' : '') + (String(y) === now.slice(0, 4) ? ' is-now' : '')
        });
        (function (yy) { yb.addEventListener('click', function () { selYear = yy; render(); pop.querySelector('.ncal-pop__months button').focus(); }); })(y);
        years.appendChild(yb);
      }
      var months = el('div', { class: 'ncal-pop__months', role: 'group', 'aria-label': 'Mese del ' + selYear });
      MONTHS.forEach(function (m, i) {
        var ym = selYear + '-' + (i < 9 ? '0' : '') + (i + 1);
        var mb = el('button', {
          type: 'button', text: m, 'aria-label': MONTHS_LONG[i] + ' ' + selYear, 'aria-pressed': String(ym === cur),
          class: 'ncal-pop__cell' + (ym === cur ? ' is-sel' : '') + (ym === now ? ' is-now' : '')
        });
        mb.addEventListener('click', function () { close(true); opts.pick(ym); });
        months.appendChild(mb);
      });
      var foot = el('div', { class: 'ncal-pop__foot' }, [
        el('span', { class: 'adm-hint', text: 'Scegli l’anno, poi il mese' }),
        el('button', { type: 'button', class: 'pill pill--sm', text: 'Questo mese' })
      ]);
      foot.children[1].addEventListener('click', function () { close(true); opts.pick(now); });
      pop.appendChild(head); pop.appendChild(years); pop.appendChild(months); pop.appendChild(foot);
    }

    function open() {
      var cur = opts.get();
      selYear = +cur.slice(0, 4);
      first = selYear - 4;
      pop = el('div', { class: 'ncal-pop', role: 'dialog', 'aria-label': 'Scegli anno e mese' });
      btn.parentNode.appendChild(pop);
      btn.setAttribute('aria-expanded', 'true');
      render();
      var s = pop.querySelector('.ncal-pop__years .is-sel'); if (s) s.focus();
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', onKey, true);
    }

    btn.addEventListener('click', function () { if (pop) close(false); else open(); });
    return { close: close };
  }

  window.NoiflaCal = { picker: picker };
})();
