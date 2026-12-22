/* ============================================================
   BLOG · fuente de datos compartida (data-driven, no hardcodeada por artículo)
   - Cada artículo declara a qué SERVICIO(S) pertenece.
   - Las palabras/frases clave se relacionan por servicio (data-service en el HTML).
   - Para sumar un artículo nuevo: agregalo a POSTS con sus services. Nada más.
   ============================================================ */
window.BlogData = (function () {

  /* Servicios que ofrecemos (con su página) */
  var services = {
    seo:      { name: 'Posicionamiento SEO / GEO', url: '/servicios/seo' },
    web:      { name: 'Sitios web',                url: '/servicios/sitios-web' },
    bots:     { name: 'Bots de WhatsApp',          url: '/servicios/bots-whatsapp' },
    agentes:  { name: 'Agentes de IA',             url: '/servicios/agentes-ia' },
    social:   { name: 'Social Media',              url: '/servicios/social-media' },
    ads:      { name: 'Campañas / Ads',            url: '/servicios/ads' },
    software: { name: 'Desarrollo de software',    url: '/servicios/desarrollo-software' },
    branding: { name: 'Branding / UI-UX',          url: '/servicios/branding-uiux' },
    consultoria:     { name: 'Consultoría IA',   url: '/servicios/consultoria-ia' },
    apps:     { name: 'Aplicaciones móviles',      url: '/aplicaciones' },
    automatizaciones:{ name: 'Automatizaciones', url: '/servicios/automatizaciones' },
  };

  /* Artículos del blog. `services` = a qué servicio se relaciona cada nota. */
  var posts = [
    { slug: 'publicar-app-google-play', title: 'Cómo publicar una app en Google Play: requisitos, prueba cerrada y revisión', url: '/blog/publicar-app-google-play', img: '/multimedia/publicar-app-google-play.webp', excerpt: 'La cuenta, los 12 testers, los formularios, la revisión y el mantenimiento que viene después.', services: ['apps', 'software'], cat: 'Tutoriales', date: '22 diciembre, 2026', base: 0 },
    { slug: 'plataforma-logistica-pedir-camiones', title: 'Plataforma para pedir camiones: cómo funciona un software de logística y fletes', url: '/blog/plataforma-logistica-pedir-camiones', img: '/multimedia/plataforma-logistica-pedir-camiones.webp', excerpt: 'Del pedido a la entrega: cercanía, documentación, negociación, seguimiento y viaje de vuelta.', services: ['software', 'apps'], cat: 'Software', date: '22 diciembre, 2026', base: 0 },
    { slug: 'app-gimnasio-calorias-rutinas', title: 'App de gimnasio: qué debe tener para registrar calorías, peso y rutinas', url: '/blog/app-gimnasio-calorias-rutinas', img: '/multimedia/app-gimnasio-calorias-rutinas.webp', excerpt: 'Comidas, gasto, rutinas y objetivos: qué funciones sirven y cómo se hacen los cálculos.', services: ['apps', 'software'], cat: 'Software', date: '22 diciembre, 2026', base: 0 },
    { slug: 'app-android-burbuja-ocr-ia', title: 'Apps que leen la pantalla: burbuja flotante y OCR en Android, explicados', url: '/blog/app-android-burbuja-ocr-ia', img: '/multimedia/app-android-burbuja-ocr-ia.webp', excerpt: 'Captura, OCR en el celular y burbuja flotante: cómo se combinan y qué permisos piden.', services: ['apps', 'agentes', 'software'], cat: 'Software', date: '22 diciembre, 2026', base: 0 },
    { slug: 'software-gestion-por-suscripcion-pymes', title: 'Software de gestión por suscripción: por qué las pymes dejaron de comprar sistemas', url: '/blog/software-gestion-por-suscripcion-pymes', img: '/multimedia/software-gestion-por-suscripcion-pymes.webp', excerpt: 'Licencia única contra cuota mensual, qué mirar antes de contratar y qué pasa con tus datos.', services: ['software'], cat: 'Software', date: '15 septiembre, 2026', base: 25 },
    { slug: 'geo-vs-seo-posicionar-pyme-ia', title: 'GEO vs SEO: cómo posicionar tu pyme en Google y en las IA', url: '/blog/geo-vs-seo-posicionar-pyme-ia', img: '/multimedia/geo-vs-seo.webp', excerpt: 'Qué es el GEO y cómo aparecer en las respuestas de ChatGPT, Gemini y Perplexity.', services: ['seo'], cat: 'Tendencias', date: '17 junio, 2026', base: 2380 },
    { slug: 'google-business-profile', title: 'Google Business Profile: optimizá tu ficha paso a paso', url: '/blog/google-business-profile', img: '/multimedia/google-business.webp', excerpt: 'Aparecé en Maps y en las búsquedas "cerca mío" de tu zona.', services: ['seo'], cat: 'Tutoriales', date: '14 junio, 2026', base: 960 },
    { slug: 'prompts-para-tu-negocio', title: 'Prompts para tu negocio: 10 plantillas que sí funcionan', url: '/blog/prompts-para-tu-negocio', img: '/multimedia/ia-prompts.webp', excerpt: 'Plantillas listas para redactar, vender y atender mejor con IA.', services: ['agentes'], cat: 'IA generativa', date: '13 junio, 2026', base: 870 },
    { slug: 'bots-whatsapp-cuando-automatizar', title: 'Bots de WhatsApp: cuándo automatizar y cuándo no', url: '/blog/bots-whatsapp-cuando-automatizar', img: '/multimedia/automatizacion.webp', excerpt: 'Qué conviene resolver con un bot y qué dejar siempre a una persona.', services: ['bots'], cat: 'Automatización', date: '8 junio, 2026', base: 540 }
  ];

  var KEY = 'bx-views';
  function readViews() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function withViews() {
    var v = readViews();
    return posts.map(function (p) {
      var o = {}; for (var k in p) o[k] = p[k];
      o.views = (p.base || 0) + (v[p.slug] || 0);
      return o;
    });
  }

  return {
    services: services,
    posts: posts,
    /* suma +1 visita al artículo actual (contador interno por navegador) */
    bump: function (slug) { var v = readViews(); v[slug] = (v[slug] || 0) + 1; try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {} },
    /* más leídos (por visitas), excluyendo el actual */
    mostRead: function (excludeSlug, limit) {
      return withViews().filter(function (p) { return p.slug !== excludeSlug; })
        .sort(function (a, b) { return b.views - a.views; })
        .slice(0, limit || 8);
    },
    /* artículos relacionados a un SERVICIO, excluyendo el actual */
    byService: function (service, excludeSlug) {
      return withViews().filter(function (p) { return p.services.indexOf(service) !== -1 && p.slug !== excludeSlug; });
    }
  };
})();
