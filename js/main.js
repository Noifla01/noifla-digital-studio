/* Noifla Digital Studio — interazioni e animazioni (JavaScript vanilla).
   Librerie: Bootstrap (modale) e GSAP con ScrollTrigger e SplitText (animazioni).
   Il resto usa IntersectionObserver, requestAnimationFrame e transizioni CSS. */
(function () {
  'use strict';

  var N = window.NOIFLA;
  var WA_NUMBER = '393522230127'; // WhatsApp Business (formato internazionale, senza +)
  var CONSENT_KEY = 'noifla_cookie_consent';
  var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  var sectorById = function (id) { return N.SECTORS.filter(function (s) { return s.id === id; })[0]; };

  document.documentElement.classList.add('js');
  if (reduced) document.documentElement.classList.add('reduced');
  $$('.js-year').forEach(function (el) { el.textContent = new Date().getFullYear(); });

  /* ---------- un solo ciclo per tutto ciò che dipende dallo scroll ---------- */
  var scrollers = [];
  var ticking = false;
  function onScrollFrame() {
    ticking = false;
    var y = window.scrollY;
    for (var i = 0; i < scrollers.length; i++) scrollers[i](y);
  }
  function requestScrollFrame() { if (!ticking) { ticking = true; requestAnimationFrame(onScrollFrame); } }
  addEventListener('scroll', requestScrollFrame, { passive: true });
  addEventListener('resize', requestScrollFrame);

  /* ---------- banner cookie + Google Consent Mode ---------- */
  (function cookies() {
    window.dataLayer = window.dataLayer || [];
    function gtag() { window.dataLayer.push(arguments); }
    // tutto negato finché l'utente non sceglie (compatibile con GTM e Cookiebot)
    gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied', wait_for_update: 500 });
    var banner = $('#cookieBanner');
    if (!banner) return;
    var panel = $('#cookiePanel'), box = $('#cookieAnalytics');
    var btn = { accept: $('#cookieAccept'), reject: $('#cookieReject'), custom: $('#cookieCustomize'), save: $('#cookieSave') };
    function read() {
      try { var v = JSON.parse(localStorage.getItem(CONSENT_KEY)); if (v) return v; } catch (e) { /* storage non disponibile */ }
      var m = document.cookie.match(/(?:^|; )noifla_consent=([^;]*)/);
      try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch (e) { return null; }
    }
    var analyticsLoaded = false;
    // Punto di integrazione: caricare qui Google Tag Manager / Analytics, solo dopo il consenso.
    function loadAnalytics() {
      if (analyticsLoaded) return; analyticsLoaded = true;
      // var s = document.createElement('script'); s.async = true;
      // s.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-XXXXXXX'; document.head.appendChild(s);
    }
    function apply(c) { gtag('consent', 'update', { analytics_storage: c.analytics ? 'granted' : 'denied' }); if (c.analytics) loadAnalytics(); }
    function show() { banner.hidden = false; requestAnimationFrame(function () { requestAnimationFrame(function () { banner.classList.add('is-in'); }); }); }
    function hide() { banner.classList.remove('is-in'); setTimeout(function () { banner.hidden = true; }, 450); }
    function save(analytics) {
      var c = { necessary: true, analytics: !!analytics, ts: Date.now() };
      try { localStorage.setItem(CONSENT_KEY, JSON.stringify(c)); } catch (e) { /* ignora */ }
      document.cookie = 'noifla_consent=' + encodeURIComponent(JSON.stringify(c)) + '; max-age=15552000; path=/; SameSite=Lax';
      apply(c); hide();
    }
    btn.accept.addEventListener('click', function () { save(true); });
    btn.reject.addEventListener('click', function () { save(false); });
    btn.save.addEventListener('click', function () { save(box.checked); });
    btn.custom.addEventListener('click', function () {
      var open = panel.hidden; panel.hidden = !open; btn.save.hidden = !open;
      btn.custom.setAttribute('aria-expanded', String(open));
    });
    $$('[data-cookie-prefs]').forEach(function (b) {
      b.addEventListener('click', function () { box.checked = !!(read() || {}).analytics; show(); });
    });
    var stored = read();
    if (stored) apply(stored); else setTimeout(show, 1500);
  })();

  /* ---------- visite: contatore anonimo, senza cookie (sezione «Visite» del gestionale) ---------- */
  (function visits() {
    var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    var url = (local ? 'http://127.0.0.1:54321' : 'https://thdrceezrtwdxeqaglib.supabase.co') + '/functions/v1/track';
    try { if (localStorage.getItem('noifla_no_track') === '1') return; } catch (e) { /* storage non disponibile: si conta */ }
    var utm = '';
    try { utm = new URLSearchParams(location.search).get('utm_source') || ''; } catch (e) { /* niente */ }
    function send(kind) {
      var body = JSON.stringify({ k: kind, p: location.pathname, r: kind === 'view' ? document.referrer : location.href, u: kind === 'view' ? utm : '', w: innerWidth });
      try {
        if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))) return;
        fetch(url, { method: 'POST', body: body, mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' } });
      } catch (e) { /* il conteggio non deve mai bloccare il sito */ }
    }
    send('view');
    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-contact], a[href*="wa.me/"]');
      if (t) send(t.hasAttribute('data-contact') ? 'preventivo' : 'whatsapp');
    }, true);
    var form = $('#contactForm');
    if (form) form.addEventListener('submit', function () { if (form.checkValidity()) send('richiesta'); });
  })();

  if (!N || !N.mockups) return; // pagine legali: basta il banner

  /* ---------- nav: sparisce scendendo, torna risalendo ---------- */
  (function nav() {
    var el = $('[data-nav]');
    if (!el) return;
    var last = window.scrollY;
    scrollers.push(function (y) {
      var half = innerHeight * 0.5;
      if (y < half) el.classList.remove('is-hidden');
      else if (y > last + 2) el.classList.add('is-hidden');
      else if (y < last - 2) el.classList.remove('is-hidden');
      el.classList.toggle('is-veiled', y > 8 && !el.classList.contains('is-hidden'));
      last = y;
    });
    el.addEventListener('focusin', function () { el.classList.remove('is-hidden'); });
  })();

  /* ---------- anteprime (immagini generate quando si avvicinano) ---------- */
  var SIZE = { desktop: 480, phone: 200, poster: 360, feature: 360 };
  // una anteprima alla volta, nei momenti liberi: il thread principale non si blocca mai a lungo
  var queue = [], busy = false;
  var idle = window.requestIdleCallback || function (f) { return setTimeout(f, 40); };
  function pump() {
    if (busy || !queue.length) return;
    busy = true;
    idle(function () {
      var img = queue.shift();
      var s = sectorById(img.getAttribute('data-mock'));
      var kind = img.getAttribute('data-kind') || (img.closest('.shot') ? 'feature' : 'poster');
      var done = function () { busy = false; pump(); };
      if (!s) { done(); return; }
      var size = +img.getAttribute('data-size') || SIZE[kind] || 360;
      N.mockups.mockupURL(s, kind, size, 0).then(function (url) {
        img.onload = function () { img.classList.add('is-loaded'); };
        img.src = url;
        done();
      }, done);
    }, { timeout: 1000 });
  }
  function hydrate(img) { queue.push(img); pump(); }
  var mockIO = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { if (e.isIntersecting) { mockIO.unobserve(e.target); hydrate(e.target); } });
  }, { rootMargin: '700px 0px' });
  $$('img[data-mock]').forEach(function (img) { mockIO.observe(img); });

  /* ---------- hero: parole che entrano, anteprime che fluttuano e seguono il mouse ---------- */
  (function hero() {
    var section = $('.hero');
    if (!section) return;
    $$('.hero__title .word').forEach(function (w, i) { w.style.setProperty('--i', i); });
    requestAnimationFrame(function () { section.classList.add('is-in'); });
    var layer = $('.hero__shots');
    if (!layer) return; // hero senza anteprime fluttuanti
    var shots = $$('.hshot', layer);
    var mx = 0, my = 0, cx = 0, cy = 0, raf = 0, scrollY0 = 0;
    function render() {
      raf = 0;
      cx += (mx - cx) * 0.08; cy += (my - cy) * 0.08;
      shots.forEach(function (s) {
        var d = parseFloat(s.getAttribute('data-depth'));
        s.style.setProperty('--px', (cx * 38 * d).toFixed(2) + 'px');
        s.style.setProperty('--py', (cy * 26 * d - scrollY0 * 0.35 * d).toFixed(2) + 'px');
      });
      if (Math.abs(mx - cx) > 0.001 || Math.abs(my - cy) > 0.001) raf = requestAnimationFrame(render);
    }
    function kick() { if (!raf) raf = requestAnimationFrame(render); }
    if (finePointer && !reduced) {
      section.addEventListener('pointermove', function (e) {
        mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; kick();
      }, { passive: true });
    }
    if (!reduced) {
      scrollers.push(function (y) { if (y < innerHeight * 1.2) { scrollY0 = y; kick(); } });
    }
    // le anteprime dell'hero si generano dopo il primo disegno, una alla volta
    $$('img', layer).forEach(function (img) { mockIO.unobserve(img); hydrate(img); });
  })();

  /* ---------- comparsa allo scroll ---------- */
  (function reveal() {
    var els = $$('[data-reveal]');
    if (reduced || !('IntersectionObserver' in window)) { els.forEach(function (e) { e.classList.add('is-in'); }); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { threshold: 0.2, rootMargin: '0px 0px -8% 0px' });
    els.forEach(function (e, i) { e.style.setProperty('--d', (i % 5) * 0.06 + 's'); io.observe(e); });
  })();

  /* ---------- con chi lavoro: elenco a fisarmonica, una riga aperta alla volta ---------- */
  (function sectors() {
    var items = $$('.sector');
    if (!items.length) return;
    function set(li, open) {
      li.classList.toggle('is-open', open);
      $('.sector__btn', li).setAttribute('aria-expanded', String(open));
    }
    items.forEach(function (li) {
      $('.sector__btn', li).addEventListener('click', function () {
        // sul computer una riga resta sempre aperta: il riquadro a destra non resta mai vuoto
        var open = matchMedia('(min-width: 861px)').matches || !li.classList.contains('is-open');
        items.forEach(function (o) { set(o, false); });
        set(li, open);
      });
    });
  })();

  /* ---------- animazioni con GSAP (ScrollTrigger + SplitText), caricato da jsDelivr ---------- */
  (function motion() {
    var root = document.documentElement;
    var g = window.gsap;
    if (!g || !window.ScrollTrigger || !window.SplitText || reduced) { root.classList.remove('anim'); return; }
    g.registerPlugin(ScrollTrigger, SplitText);
    var ease = 'expo.out';

    // hero: nessuna attesa di GSAP, l'ingresso è in CSS (il titolo si vede subito)

    // titoli delle sezioni: parole che salgono quando arrivano a schermo
    $$('.sec__title, .close__title, .close__h').forEach(function (h) {
      SplitText.create(h, {
        type: 'lines,words', mask: 'lines', autoSplit: true,
        onSplit: function (self) {
          return g.from(self.words, { yPercent: 105, duration: 1, ease: ease, stagger: 0.04,
            scrollTrigger: { trigger: h, start: 'top 88%', once: true } });
        }
      });
    });

    // gruppi di elementi che entrano uno dopo l'altro
    function stagger(sel, from, trigger) {
      var els = $$(sel);
      if (!els.length) return;
      g.from(els, Object.assign({ autoAlpha: 0, duration: 1, ease: ease, stagger: 0.09,
        scrollTrigger: { trigger: trigger || els[0], start: 'top 85%', once: true } }, from));
    }
    // sul telefono prezzi e lavori scorrono di lato: niente ingresso animato, se no il primo swipe va a vuoto
    if (!matchMedia('(max-width: 767.98px)').matches) {
      stagger('.plan', { y: 50 }, '.plans__grid');
      stagger('.case__shot', { y: 60, scale: .97 });
      stagger('.case__text > *', { y: 24 });
    }
    stagger('.about__text p, .about__sign', { y: 20 });
    stagger('.faq__list .accordion-item', { y: 18 }, '.faq__list');

    // sito Lum: l'immagine scorre leggermente più lenta della pagina
    var shot = $('.case__shot img, .case__shot .pcard__mock');
    if (shot) g.fromTo(shot, { yPercent: -4 }, { yPercent: 4, ease: 'none',
      scrollTrigger: { trigger: '.case__shot', start: 'top bottom', end: 'bottom top', scrub: true } });

    // con chi lavoro: quando una riga si apre, le voci del sito sul telefono compaiono una alla volta
    $$('.sector__btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var li = btn.closest('.sector');
        if (!li.classList.contains('is-open')) return;
        g.from($$('.scene__site, .scene__h, .scene__list li, .scene__tiles span, .scene__cta', li),
          { autoAlpha: 0, y: 10, duration: .6, ease: 'power3.out', stagger: 0.07, delay: 0.35, clearProps: 'all' });
        g.from($('.scene__phone', li), { y: 24, rotate: 2, duration: 1, ease: ease, clearProps: 'transform' });
      });
    });
  })();

  /* ---------- prezzi: su mobile le due card scorrono di lato, i pallini seguono ---------- */
  (function plans() {
    var grid = $('.plans__grid');
    if (!grid) return;
    var cards = $$('.plan', grid), dots = $$('.plans__dots i');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        var i = cards.indexOf(e.target);
        dots.forEach(function (d, j) { d.classList.toggle('is-active', i === j); });
      });
    }, { root: grid, threshold: 0.6 });
    cards.forEach(function (c) { io.observe(c); });
  })();

  /* ---------- lavori: le frecce spostano di una scheda e si spengono agli estremi ---------- */
  (function work() {
    var track = $('.work__track');
    if (!track) return;
    var btns = $$('[data-work]');
    function update() {
      btns[0].disabled = track.scrollLeft < 4;
      btns[1].disabled = track.scrollLeft > track.scrollWidth - track.clientWidth - 4;
    }
    btns.forEach(function (b) {
      b.addEventListener('click', function () {
        var cards = $$('.case', track), step = cards[1].offsetLeft - cards[0].offsetLeft;
        track.scrollBy({ left: step * b.dataset.work, behavior: reduced ? 'auto' : 'smooth' });
      });
    });
    track.addEventListener('scroll', update, { passive: true });
    addEventListener('resize', update);
    update();
  })();

  /* ---------- hero: campo di punti verdi in prospettiva, onde lente che si alzano dove passa il cursore o il dito ---------- */
  (function field() {
    var cv = $('.hero__field');
    if (!cv || !cv.getContext) return;
    var ctx = cv.getContext('2d');
    var W = 0, H = 0, cols = 0, rows = 0, px = -1e4, py = -1e4, lift = 0, raf = 0, visible = true, t0 = performance.now();
    function size() {
      var r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = r.width; H = r.height;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = W < 700 ? 58 : 120; rows = W < 700 ? 34 : 48;
      if (!raf) draw(performance.now());
    }
    function draw(now) {
      raf = 0;
      var t = (now - t0) / 1000, f = H * 0.8, hz = H * 0.2, cx = W / 2, sig = Math.max(W, H) * 0.12;
      lift += ((px > -1e4 ? 1 : 0) - lift) * 0.06; // la risposta al cursore entra ed esce morbida
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#2ee59d';
      for (var j = 0; j < rows; j++) {
        var z = 1.3 + (rows - 1 - j) * 8.6 / rows; // dal fondo verso chi guarda
        var half = W * 0.62 * z / f;
        for (var i = 0; i < cols; i++) {
          var x = (i / (cols - 1) * 2 - 1) * half;
          var y = 0.26 * (Math.sin(x * 1.2 + t * 0.8) + Math.sin(z * 1.4 - t * 1.05));
          var sx = cx + x * f / z, sy = hz + (1 - y) * f / z;
          var dx = sx - px, dy = sy - py;
          y += 0.9 * lift * Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig));
          sy = hz + (1 - y) * f / z;
          if (sx < -4 || sx > W + 4 || sy > H + 4) continue;
          var d = Math.max(1.2, 4.4 / z);
          ctx.globalAlpha = clamp((0.3 + (y + 0.5) * 0.8) * (1.25 - z / 12), 0.08, 1);
          ctx.fillRect(sx - d / 2, sy - d / 2, d, d);
        }
      }
      ctx.globalAlpha = 1;
      if (!reduced && visible && !document.hidden) raf = requestAnimationFrame(draw);
    }
    function wake() { if (!raf && !reduced && visible && !document.hidden) raf = requestAnimationFrame(draw); }
    addEventListener('pointermove', function (e) {
      var r = cv.getBoundingClientRect(); px = e.clientX - r.left; py = e.clientY - r.top;
    }, { passive: true });
    document.addEventListener('pointerleave', function () { px = py = -1e4; });
    addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') px = py = -1e4; }, { passive: true });
    new IntersectionObserver(function (en) { visible = en[0].isIntersecting; wake(); }).observe(cv);
    document.addEventListener('visibilitychange', wake);
    if (window.ResizeObserver) new ResizeObserver(size).observe(cv); else addEventListener('resize', size);
    size();
  })();

  /* ---------- contatto: modale Bootstrap che apre WhatsApp con il messaggio pronto ---------- */
  /* ---------- prezzi: interruttore mensile / annuale ---------- */
  (function billing() {
    var box = $('#prezzi');
    if (!box) return;
    var opts = box.querySelectorAll('[data-billing]');
    Array.prototype.forEach.call(opts, function (b) {
      b.addEventListener('click', function () {
        var year = b.getAttribute('data-billing') === 'year';
        box.classList.toggle('is-annual', year);
        Array.prototype.forEach.call(opts, function (o) { o.setAttribute('aria-pressed', String(o === b)); });
      });
    });
  })();

  (function contact() {
    var el = $('#contact');
    if (!el) return;
    var form = $('#contactForm'), msg = $('#cMsg');
    var modal = null, autoMsg = '';
    function getModal() { return modal || (window.bootstrap ? (modal = bootstrap.Modal.getOrCreateInstance(el)) : null); }
    document.addEventListener('click', function (e) {
      var t = e.target.closest('[data-contact]');
      if (!t) return;
      e.preventDefault();
      var topic = t.getAttribute('data-contact');
      // il testo precompilato segue l'ultimo pulsante cliccato; se il cliente ha scritto qualcosa di suo, non lo tocchiamo
      if (topic && (!msg.value.trim() || msg.value === autoMsg)) {
        autoMsg = /^(Piano|Pacchetto) /.test(topic) ? 'Mi interessa il ' + topic + (/^Pacchetto/.test(topic) ? ' (12 mesi a prezzo scontato).' : '.')
          : topic === 'Gestionale su misura' ? 'Mi interessa un gestionale su misura. Mi servirebbe per: '
          : 'Mi interessa un sito come il concept "' + topic + '".';
        msg.value = autoMsg;
      }
      var m = getModal();
      if (m) m.show();
      else window.open('https://wa.me/' + WA_NUMBER, '_blank', 'noopener');
    });
    // promo «Porta un amico»: il link dell'amico (?amico=CODICE) precompila il codice
    var amico = $('#cAmico'), refCode = '';
    try {
      refCode = (new URLSearchParams(location.search).get('amico') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      if (refCode) sessionStorage.setItem('noifla_amico', refCode);
      else refCode = sessionStorage.getItem('noifla_amico') || '';
    } catch (err) { /* senza storage il codice vale solo per questa pagina */ }
    if (amico && refCode) amico.value = refCode;
    el.addEventListener('shown.bs.modal', function () { $('#cNome').focus(); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.classList.add('was-validated');
        var bad = form.querySelector(':invalid'); if (bad) bad.focus();
        return;
      }
      var v = function (id) { return $(id).value.trim(); };
      var code = amico ? amico.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
      var testo = 'Ciao Noifla! Sono ' + v('#cNome') + '. Vorrei un preventivo e la prima bozza del sito. Recapito: ' + v('#cContatto') + '. ' +
        (code ? 'Codice amico: ' + code + '. ' : '') + v('#cMsg');
      window.open('https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(testo), '_blank', 'noopener');
      form.reset(); form.classList.remove('was-validated');
      if (amico && refCode) amico.value = refCode;
      var m = getModal(); if (m) m.hide();
    });
  })();


  /* ---------- email da computer ----------
     Su PC il link mailto apre il programma di posta di Windows/macOS: se non è configurato
     non succede nulla. Da computer copiamo anche l'indirizzo e lo diciamo con un avviso. */
  (function mailCopy() {
    if (!finePointer) return;
    var note = null, timer = 0;
    function show(msg) {
      if (!note) {
        note = document.createElement('div');
        note.className = 'mail-note'; note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');
        document.body.appendChild(note);
      }
      note.textContent = msg; note.classList.add('is-on');
      clearTimeout(timer); timer = setTimeout(function () { note.classList.remove('is-on'); }, 4000);
    }
    document.addEventListener('click', function (e) {
      var a = e.target.closest('a[href^="mailto:"]');
      if (!a) return;
      var email = a.getAttribute('href').slice(7).split('?')[0];
      var ok = function () { show('Email copiata: ' + email + '. Se non si apre la posta, incollala nel tuo programma o in Gmail.'); };
      var ko = function () { show('Scrivici a ' + email); };
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(email).then(ok, ko); else ko();
    });
  })();


  requestScrollFrame();
})();
