// pagina di ritorno da Stripe Checkout: mostra l'esito giusto (?esito=ok oppure ?esito=annullato)
(function () {
  var ko = new URLSearchParams(location.search).get('esito') === 'annullato';
  document.getElementById('esitoOk').hidden = ko;
  document.getElementById('esitoNo').hidden = !ko;
})();
