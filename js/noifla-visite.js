/* Noifla Digital Studio · contatore visite per i siti dei clienti.
   Si aggiunge al sito del cliente con una riga, prima di </body>:
     <script defer src="https://noifla-digital-studio.pages.dev/js/noifla-visite.js"></script>
   Conta le pagine viste e i clic su «Chiama» (link tel:) e WhatsApp, in modo anonimo:
   niente cookie, niente dati personali. I numeri arrivano nella scheda del cliente nel gestionale.
   Il titolare non viene contato se apre una volta il sito con «?noifla_no_track=1» (per tornare
   a essere contato: «?noifla_no_track=0»). */
(function () {
  'use strict';
  var url = 'https://thdrceezrtwdxeqaglib.supabase.co/functions/v1/track';
  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = null; }
  try {
    var flag = params && params.get('noifla_no_track');
    if (flag === '1') localStorage.setItem('noifla_no_track', '1');
    if (flag === '0') localStorage.removeItem('noifla_no_track');
    if (localStorage.getItem('noifla_no_track') === '1') return;
  } catch (e) { /* storage non disponibile: si conta */ }
  var utm = (params && params.get('utm_source')) || '';

  function send(kind) {
    var body = JSON.stringify({ k: kind, p: location.pathname, r: kind === 'view' ? document.referrer : location.href, u: kind === 'view' ? utm : '', w: window.innerWidth });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))) return;
      fetch(url, { method: 'POST', body: body, mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' } });
    } catch (e) { /* il conteggio non deve mai bloccare il sito */ }
  }

  send('view');
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!t) return;
    var h = t.getAttribute('href') || '';
    if (/^tel:/i.test(h)) send('chiama');
    else if (/^(https?:\/\/)?(wa\.me|api\.whatsapp\.com|(web\.)?whatsapp\.com\/send)/i.test(h) || /^whatsapp:/i.test(h)) send('whatsapp');
  }, true);
})();
