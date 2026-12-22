/* estado-sitios.js — si un producto está caído, sus enlaces llevan a WhatsApp.
   El navegador no puede leer el 502 de otro dominio, así que lo pregunta
   chat-api (GET /api/estado, con caché de un minuto). Si el sitio responde bien,
   o si no se pudo averiguar, acá no se toca nada: el enlace del HTML es el real.
   Lo agrega vite.config.js a todas las páginas; el portfolio (public/) lo pide a mano. */
(function () {
  'use strict';
  var NOMBRES = {
    'vet360ia.online': 'Vet 360iA',
    'carta360ia.online': 'Carta 360iA',
    'ruteapp.site': 'Ruteapp',
    'wilddraft.online': 'Wild Draft'
  };
  var yo = document.currentScript;
  var numero = (yo && yo.getAttribute('data-wa')) || '5491125526561';

  function etiquetar(a) {
    var puesto = false;
    [].slice.call(a.childNodes).forEach(function (n) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) return;
      n.nodeValue = puesto ? '' : 'Contactar ';
      puesto = true;
    });
  }

  function cambiar(caidos) {
    var links = document.querySelectorAll('a[href^="http"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var host = a.hostname.replace(/^www\./, '');
      if (caidos.indexOf(host) < 0 || !NOMBRES[host]) continue;
      a.href = 'https://wa.me/' + numero + '?text=' +
        encodeURIComponent('Hola, quiero información sobre ' + NOMBRES[host]);
      if (!a.matches('.g-btn, .g-card-mas, .btn')) continue;
      /* Dos botones juntos al mismo producto quedarían iguales: se deja uno. */
      if (a.parentNode.querySelector('[data-caido="' + host + '"]')) { a.style.display = 'none'; continue; }
      a.setAttribute('data-caido', host);
      etiquetar(a);
    }
  }

  fetch('/api/estado')
    .then(function (r) { return r.ok ? r.json() : { caidos: [] }; })
    .then(function (d) {
      var caidos = d.caidos || [];
      if (!caidos.length) return;
      cambiar(caidos);
      /* La home es React y el pie llega por fetch: pueden aparecer después. */
      new MutationObserver(function () { cambiar(caidos); })
        .observe(document.documentElement, { childList: true, subtree: true });
    })
    .catch(function () { /* sin dato, los enlaces quedan como están */ });
})();
