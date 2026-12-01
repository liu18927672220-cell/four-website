// Google Analytics 4 and Meta Pixel — loaded only when their IDs are set in Admin → Settings.
// Tracks page views, every request sent from the form (Lead) and clicks on WhatsApp / phone links (Contact).
(function () {
  'use strict';
  var me = document.currentScript;
  if (!me) return;
  var ga = me.getAttribute('data-ga');
  var pixel = me.getAttribute('data-pixel');
  var eventMeta = document.querySelector('meta[name="four-event"]');
  var pageEvent = eventMeta ? eventMeta.getAttribute('content') : '';

  function load(src) {
    var s = document.createElement('script');
    s.async = true;
    s.src = src;
    document.head.appendChild(s);
  }

  if (ga && /^G-[A-Z0-9]{4,15}$/.test(ga)) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () {
      window.dataLayer.push(arguments);
    };
    window.gtag('js', new Date());
    window.gtag('config', ga, { anonymize_ip: true });
    load('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ga));
  }

  if (pixel && /^\d{8,20}$/.test(pixel)) {
    var fbq = (window.fbq = function () {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
      else fbq.queue.push(arguments);
    });
    if (!window._fbq) window._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    load('https://connect.facebook.net/en_US/fbevents.js');
    fbq('init', pixel);
    fbq('track', 'PageView');
  }

  function track(name, params) {
    try {
      if (window.gtag) window.gtag('event', name === 'Lead' ? 'generate_lead' : 'contact', params || {});
      if (window.fbq) window.fbq('track', name, params || {});
    } catch (e) {
      /* never break the page */
    }
  }

  if (pageEvent === 'lead') track('Lead');

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.indexOf('https://wa.me/') === 0) track('Contact', { method: 'whatsapp' });
    else if (href.indexOf('tel:') === 0) track('Contact', { method: 'phone' });
  });
})();
