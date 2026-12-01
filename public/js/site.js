// Four — small progressive enhancements. The site works fully without JavaScript.
(function () {
  'use strict';

  var header = document.querySelector('[data-header]');
  var toggle = document.querySelector('[data-nav-toggle]');

  // Header border once the page scrolls.
  if (header) {
    var onScroll = function () {
      header.classList.toggle('is-scrolled', window.scrollY > 8);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Mobile menu.
  if (header && toggle) {
    var setOpen = function (open) {
      header.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
      document.documentElement.style.overflow = open ? 'hidden' : '';
    };
    toggle.addEventListener('click', function () {
      setOpen(!header.classList.contains('nav-open'));
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && header.classList.contains('nav-open')) {
        setOpen(false);
        toggle.focus();
      }
    });
    header.querySelectorAll('.site-nav a').forEach(function (a) {
      a.addEventListener('click', function () {
        setOpen(false);
      });
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1080) setOpen(false);
    });
  }

  // Request form: email becomes required when "email" is the chosen contact method,
  // and the submit button is disabled after the first click to avoid double sending.
  // On the static (Netlify) site the browser also checks the phone number and creates the request number.
  var REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var REF_PATTERN = /^F4-[A-HJ-NP-Z2-9]{6}$/;

  var newRef = function () {
    var bytes = new Uint8Array(6);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
    var s = '';
    for (var j = 0; j < 6; j++) s += REF_ALPHABET.charAt(bytes[j] % REF_ALPHABET.length);
    return 'F4-' + s;
  };

  // Same rules as the server: Iraqi mobiles become +9647XXXXXXXXX, other countries need +code.
  var normalizePhone = function (value) {
    var raw = String(value || '')
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06f0); })
      .replace(/[\s\-().]/g, '');
    var iq = raw.match(/^(?:\+964|00964|964)?0?(7\d{9})$/);
    if (iq) return '+964' + iq[1];
    var intl = raw.replace(/^00/, '+');
    return /^\+[1-9]\d{7,14}$/.test(intl) ? intl : '';
  };

  var form = document.querySelector('[data-request-form]');
  if (form) {
    var isStatic = form.hasAttribute('data-static');
    var email = form.querySelector('#email');
    var phone = form.querySelector('#phone');
    var btn = form.querySelector('[data-submit]');
    var btnLabel = btn ? btn.textContent : '';
    var serviceBoxes = form.querySelectorAll('input[data-service]');
    var firstService = serviceBoxes[0];

    // Static site: pre-select the service from ?service=… (the server does this on the full site).
    if (isStatic && window.URLSearchParams) {
      var wanted = new URLSearchParams(window.location.search).getAll('service');
      serviceBoxes.forEach(function (box) {
        if (wanted.indexOf(box.getAttribute('data-service')) !== -1) box.checked = true;
      });
    }

    var syncEmail = function () {
      var chosen = form.querySelector('input[name="contact_method"]:checked');
      var method = chosen ? chosen.getAttribute('data-method') || chosen.value : '';
      if (email) email.required = method === 'email';
    };
    form.querySelectorAll('input[name="contact_method"]').forEach(function (r) {
      r.addEventListener('change', syncEmail);
    });
    syncEmail();

    form.addEventListener('submit', function (e) {
      var anyService = form.querySelector('input[data-service]:checked');
      if (firstService) {
        firstService.setCustomValidity(anyService ? '' : 'اختر خدمة واحدة على الأقل');
        if (!anyService) {
          e.preventDefault();
          firstService.reportValidity();
          return;
        }
      }
      if (isStatic) {
        if (phone) {
          var normalized = normalizePhone(phone.value);
          phone.setCustomValidity(normalized ? '' : 'رقم الهاتف غير صحيح. مثال: 07701234567');
          if (!normalized) {
            e.preventDefault();
            phone.reportValidity();
            return;
          }
          phone.value = normalized;
        }
        var ref = newRef();
        var refInput = form.querySelector('[data-ref-input]');
        var subject = form.querySelector('[data-subject]');
        if (refInput) refInput.value = ref;
        if (subject) subject.value = 'طلب جديد ' + ref + ' من موقع Four';
        try {
          window.sessionStorage.setItem('four-ref', ref);
        } catch (err) {
          /* storage blocked: the thanks page shows its general message */
        }
      }
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'جاري الإرسال…';
      }
    });
    serviceBoxes.forEach(function (c) {
      c.addEventListener('change', function () {
        if (firstService) firstService.setCustomValidity('');
      });
    });
    if (phone) {
      phone.addEventListener('input', function () {
        phone.setCustomValidity('');
      });
    }
    // Coming back with the browser's Back button: make the button usable again.
    window.addEventListener('pageshow', function (ev) {
      if (ev.persisted && btn) {
        btn.disabled = false;
        btn.textContent = btnLabel;
      }
    });
  }

  // Thanks page (static site): show the request number created just before sending.
  var refBox = document.querySelector('[data-ref-box]');
  if (refBox) {
    var saved = null;
    try {
      saved = window.sessionStorage.getItem('four-ref');
      window.sessionStorage.removeItem('four-ref');
    } catch (err) {
      saved = null;
    }
    var refText = refBox.querySelector('[data-ref]');
    if (saved && REF_PATTERN.test(saved) && refText) {
      refText.textContent = saved;
      refBox.hidden = false;
      var fallback = document.querySelector('[data-ref-fallback]');
      if (fallback) fallback.hidden = true;
    }
  }

  // Motion: below the opening block, sections and cards slide in as they reach the screen,
  // and the numbers in the stats band count up. Nothing is hidden without JavaScript, and
  // nothing moves for visitors who asked their device for reduced motion.
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduceMotion && 'IntersectionObserver' in window) {
    var REVEAL = '.section-head, .branch, .feature, .step, .service-block, .package, .project-card, .offer, .post-card,' +
      ' .testimonial, .member, .mission, .faq-item, .price-list, .related-service, .cta-band, .stats li, .empty-work,' +
      ' .custom-package > *, .split > *, .clients li, .offers-head, .faq-group > h2, .card';
    var shown = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        shown.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.1 });
    var screenBottom = (window.innerHeight || 800) * 0.92;

    document.querySelectorAll(REVEAL).forEach(function (el) {
      if (el.closest('.hero, .page-hero')) return; // the opening block has its own animation
      if (el.parentElement && el.parentElement.closest(REVEAL)) return; // its container already moves
      if (el.getBoundingClientRect().top < screenBottom) return; // already on screen: leave it as it is
      // Cards in the same row come in one after another.
      var row = Array.prototype.filter.call(el.parentElement ? el.parentElement.children : [], function (c) {
        return c.matches(REVEAL);
      });
      var place = row.indexOf(el);
      if (place > 0) el.style.setProperty('--reveal-delay', (place % 4) * 90 + 'ms');
      el.classList.add('reveal');
      shown.observe(el);
    });

    // Numbers such as "+120" or "98%" count up from zero once they are on screen.
    // Anything else (such as "24/7") stays as written.
    var counting = [];
    var counted = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        counted.unobserve(entry.target);
        var job = counting.filter(function (j) { return j.el === entry.target; })[0];
        if (!job) return;
        var start = null;
        var tick = function (now) {
          if (start === null) start = now;
          var t = Math.min(1, (now - start) / 1400);
          var n = Math.round(job.target * (1 - Math.pow(1 - t, 3)));
          job.el.textContent = job.before + (job.commas ? n.toLocaleString('en-US') : String(n)) + job.after;
          if (t < 1) window.requestAnimationFrame(tick);
        };
        window.requestAnimationFrame(tick);
      });
    }, { threshold: 0.6 });
    document.querySelectorAll('.stats strong').forEach(function (el) {
      if (el.getBoundingClientRect().top < screenBottom) return;
      var text = el.textContent.trim();
      var m = /^(\D*)(\d[\d,]*)(\D*)$/.exec(text);
      var target = m ? parseInt(m[2].replace(/,/g, ''), 10) : 0;
      if (!(target > 0)) return;
      counting.push({ el: el, target: target, before: m[1], after: m[3], commas: m[2].indexOf(',') !== -1 });
      el.textContent = m[1] + '0' + m[3];
      counted.observe(el);
    });
  }
})();
