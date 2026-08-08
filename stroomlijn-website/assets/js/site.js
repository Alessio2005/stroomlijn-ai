/* ============================================================
   STROOMLIJN AI — scroll-choreografie & interactie
   Apple-stijl: rAF scroll-progress, reveals, zoom-stage,
   kinetic type, counters, parallax. Respecteert reduced-motion.
   ============================================================ */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $  = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };

  /* ---------- portaal-links: productie-URL, lokaal omgeleid ----------
     De href in de HTML is altijd de productie-URL (https://app.stroomlijn.ai).
     Dat is bewust: zonder JavaScript werkt de knop in productie gewoon, en er
     is geen moment waarop hij naar een localhost-adres wijst dat een bezoeker
     nooit kan bereiken.

     Draait de site lokaal, dan bestaat dat subdomein nog niet en zou de knop
     op DNS_PROBE_FINISHED_NXDOMAIN uitkomen. In dat geval — en alleen dan —
     wijzen we hem naar de dev-poort van het dashboard. Overschrijf die met
     `window.STROOMLIJN_PORTAL_URL = '...'` vóór dit script als het dashboard
     ergens anders draait. */
  (function rewritePortalLinks() {
    var host = location.hostname;
    var isLocal = location.protocol === 'file:' || host === 'localhost' ||
                  host === '127.0.0.1' || host === '::1' || /\.local$/.test(host);
    if (!isLocal) return;

    var base = (window.STROOMLIJN_PORTAL_URL || 'http://localhost:3000').replace(/\/+$/, '');
    $$('[data-portal]').forEach(function (a) {
      a.setAttribute('href', base + '/' + a.getAttribute('data-portal'));
      // Geen `title` hier: dat attribuut overschrijft de toegankelijke naam,
      // waardoor een schermlezer "Lokale ontwikkelomgeving …" voorleest in
      // plaats van "Inloggen". Het omgeleide adres staat al in de statusbalk.
      a.setAttribute('data-portal-local', base);
    });
  })();

  /* ---------- navigatie ---------- */
  var nav = $('.nav');
  function onNavScroll() {
    if (nav) nav.classList.toggle('is-scrolled', window.scrollY > 24);
  }
  onNavScroll();
  window.addEventListener('scroll', onNavScroll, { passive: true });

  var burger = $('.burger');
  var menu = $('.mobile-menu');
  if (burger && menu) {
    burger.addEventListener('click', function () {
      var open = menu.classList.toggle('is-open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.style.overflow = open ? 'hidden' : '';
    });
    $$('a', menu).forEach(function (a) {
      a.addEventListener('click', function () {
        menu.classList.remove('is-open');
        document.body.style.overflow = '';
      });
    });
  }

  /* actieve navigatielink */
  var here = (location.pathname.split('/').pop() || 'index.html');
  $$('.nav-links a').forEach(function (a) {
    if (a.getAttribute('href') === here) a.classList.add('is-active');
  });

  /* ---------- reveal-engine ---------- */
  $$('[data-stagger]').forEach(function (group) {
    $$('[data-reveal]', group).forEach(function (el, i) {
      el.style.setProperty('--d', (i * 85) + 'ms');
    });
  });

  if ('IntersectionObserver' in window && !reduceMotion) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    $$('[data-reveal]').forEach(function (el) { io.observe(el); });
  } else {
    $$('[data-reveal]').forEach(function (el) { el.classList.add('is-in'); });
  }

  /* in-view trigger voor blokken (adoptiebalken e.d.) */
  if ('IntersectionObserver' in window) {
    var ioBlock = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('is-in');
          ioBlock.unobserve(e.target);
        }
      });
    }, { threshold: 0.35 });
    $$('[data-inview]').forEach(function (el) { ioBlock.observe(el); });
  }

  /* ---------- tellers ---------- */
  function animateCount(el) {
    var to = parseFloat(el.getAttribute('data-to') || '0');
    var dec = parseInt(el.getAttribute('data-dec') || '0', 10);
    var pre = el.getAttribute('data-pre') || '';
    var suf = el.getAttribute('data-suf') || '';
    var dur = 1600;
    var t0 = null;
    function frame(t) {
      if (!t0) t0 = t;
      var p = clamp((t - t0) / dur, 0, 1);
      var eased = 1 - Math.pow(1 - p, 4);
      var val = (to * eased).toFixed(dec).replace('.', ',');
      el.textContent = pre + val + suf;
      if (p < 1) requestAnimationFrame(frame);
    }
    if (reduceMotion) {
      el.textContent = pre + to.toFixed(dec).replace('.', ',') + suf;
    } else {
      requestAnimationFrame(frame);
    }
  }
  if ('IntersectionObserver' in window) {
    var ioCount = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          animateCount(e.target);
          ioCount.unobserve(e.target);
        }
      });
    }, { threshold: 0.6 });
    $$('[data-count]').forEach(function (el) { ioCount.observe(el); });
  }

  /* ---------- rAF scroll-choreografie ---------- */
  var heroInner = $('.hero-inner');
  var orbs = $$('.orb[data-speed]');
  var zoomWraps = $$('.zoom-wrap');
  var scrollys = $$('.scrolly');
  var timelines = $$('[data-timeline]');
  var ticking = false;

  /* kinetic type voorbereiden: split in woorden */
  scrollys.forEach(function (sc) {
    var target = $('.scrolly-words', sc);
    if (!target || target.dataset.split) return;
    var words = [];
    $$('[data-line]', target).forEach(function (line) {
      var hl = line.hasAttribute('data-hl');
      var text = line.textContent.trim().split(/\s+/);
      var frag = document.createDocumentFragment();
      text.forEach(function (w) {
        var span = document.createElement('span');
        span.className = 'w' + (hl ? ' hl' : '');
        span.textContent = w;
        frag.appendChild(span);
        frag.appendChild(document.createTextNode(' '));
        words.push(span);
      });
      line.innerHTML = '';
      line.appendChild(frag);
    });
    target.dataset.split = '1';
    sc._words = words;
  });

  function progressOf(el, lengthVH) {
    /* 0 zodra element de top raakt, 1 na (hoogte - viewport) gescrold */
    var rect = el.getBoundingClientRect();
    var total = el.offsetHeight - window.innerHeight * (lengthVH || 1);
    return clamp(-rect.top / Math.max(total, 1), 0, 1);
  }

  function tick() {
    ticking = false;
    var y = window.scrollY;

    /* hero-parallax: content zakt weg & vervaagt */
    if (heroInner) {
      var hp = clamp(y / (window.innerHeight * 0.9), 0, 1);
      heroInner.style.transform = 'translateY(' + (hp * 60) + 'px) scale(' + (1 - hp * 0.06) + ')';
      heroInner.style.opacity = String(1 - hp * 1.1);
    }

    /* orbs-parallax */
    orbs.forEach(function (o) {
      var sp = parseFloat(o.getAttribute('data-speed') || '0.1');
      o.style.transform = 'translateY(' + (-y * sp) + 'px)';
    });

    /* zoom-stage */
    zoomWraps.forEach(function (wrap) {
      var p = progressOf(wrap, 1);
      var obj = $('.zoom-obj', wrap);
      var head = $('.zoom-head', wrap);
      if (obj) {
        var zin = clamp(p / 0.45, 0, 1);                 /* eerste 45%: inzoomen */
        var e = 1 - Math.pow(1 - zin, 3);
        obj.style.setProperty('--zs', (0.7 + e * 0.3).toFixed(4));
        obj.style.setProperty('--zy', ((1 - e) * 46).toFixed(2) + 'px');
        obj.classList.toggle('play', p > 0.18);
      }
      if (head) {
        head.style.opacity = String(1 - clamp((p - 0.3) / 0.2, 0, 1) * 0.4);
      }
      /* captions wisselen */
      var caps = $$('.zoom-caption p', wrap);
      if (caps.length) {
        var idx = Math.min(caps.length - 1, Math.floor(clamp((p - 0.35) / 0.6, 0, 0.999) * caps.length));
        caps.forEach(function (c, i) {
          var on = i === idx && p > 0.3;
          c.style.opacity = on ? '1' : '0';
          c.style.transform = on ? 'none' : 'translateY(12px)';
          c.style.position = i === 0 ? 'relative' : 'absolute';
        });
      }
    });

    /* kinetic type */
    scrollys.forEach(function (sc) {
      if (!sc._words) return;
      var p = progressOf(sc, 1);
      var n = Math.floor(p * (sc._words.length + 2));
      sc._words.forEach(function (w, i) { w.classList.toggle('on', i < n); });
    });

    /* tijdlijn-voortgang */
    timelines.forEach(function (tl) {
      var rect = tl.getBoundingClientRect();
      var p = clamp((window.innerHeight * 0.72 - rect.top) / rect.height, 0, 1);
      tl.style.setProperty('--tp', p.toFixed(4));
      $$('.tl-item', tl).forEach(function (item) {
        var r = item.getBoundingClientRect();
        item.classList.toggle('is-on', r.top < window.innerHeight * 0.72);
      });
    });
  }

  function requestTick() {
    if (!ticking) { ticking = true; requestAnimationFrame(tick); }
  }
  if (!reduceMotion) {
    window.addEventListener('scroll', requestTick, { passive: true });
    window.addEventListener('resize', requestTick);
    requestTick();
  } else {
    $$('.zoom-caption p').forEach(function (c, i) { c.style.opacity = i === 0 ? '1' : '0'; c.style.position = i === 0 ? 'relative' : 'absolute'; });
    $$('.tl-item').forEach(function (i) { i.classList.add('is-on'); });
    timelines.forEach(function (tl) { tl.style.setProperty('--tp', '1'); });
    zoomWraps.forEach(function (w) { var o = $('.zoom-obj', w); if (o) o.classList.add('play'); });
  }

  /* ---------- FAQ-accordeon ---------- */
  $$('.faq-item').forEach(function (item) {
    var q = $('.faq-q', item);
    var a = $('.faq-a', item);
    if (!q || !a) return;
    q.setAttribute('aria-expanded', 'false');
    q.addEventListener('click', function () {
      var open = item.classList.contains('is-open');
      $$('.faq-item.is-open').forEach(function (other) {
        other.classList.remove('is-open');
        $('.faq-a', other).style.maxHeight = '0px';
        $('.faq-q', other).setAttribute('aria-expanded', 'false');
      });
      if (!open) {
        item.classList.add('is-open');
        a.style.maxHeight = a.scrollHeight + 'px';
        q.setAttribute('aria-expanded', 'true');
      }
    });
  });

  /* ---------- hero-achtergrond: canvas gradient-flow ---------- */
  var canvas = document.getElementById('heroCanvas');
  if (canvas && canvas.getContext) {
    var ctx = canvas.getContext('2d');
    var W, H, t = 0;
    var blobs = [
      { x: .22, y: .30, r: .48, c: [244, 244, 245], s: .00042, ph: 0 },
      { x: .78, y: .24, r: .42, c: [161, 161, 170], s: .00035, ph: 2.1 },
      { x: .55, y: .78, r: .52, c: [212, 212, 216], s: .00030, ph: 4.2 },
      { x: .12, y: .85, r: .38, c: [113, 113, 122], s: .00048, ph: 1.3 }
    ];
    function sizeCanvas() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.6);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    sizeCanvas();
    window.addEventListener('resize', sizeCanvas);

    function drawFrame(now) {
      t = now;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#0A0A0B';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      blobs.forEach(function (b) {
        var bx = (b.x + Math.sin(t * b.s + b.ph) * 0.09) * W;
        var by = (b.y + Math.cos(t * b.s * 1.2 + b.ph) * 0.10) * H;
        var br = b.r * Math.max(W, H) * (1 + Math.sin(t * b.s * 0.8 + b.ph) * 0.08);
        var g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
        g.addColorStop(0, 'rgba(' + b.c.join(',') + ',0.10)');
        g.addColorStop(0.55, 'rgba(' + b.c.join(',') + ',0.03)');
        g.addColorStop(1, 'rgba(' + b.c.join(',') + ',0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalCompositeOperation = 'source-over';
    }

    if (reduceMotion) {
      drawFrame(1200);
    } else {
      (function loop(now) {
        drawFrame(now || 0);
        canvas._raf = requestAnimationFrame(loop);
      })(0);
    }
  }

  /* ---------- hero-beeld (Higgsfield) — fade in zodra geladen ---------- */
  var heroImg = document.getElementById('heroImg');
  if (heroImg) {
    var markReady = function () { heroImg.classList.add('is-ready'); };
    if (heroImg.complete && heroImg.naturalWidth > 0) { markReady(); }
    else {
      heroImg.addEventListener('load', markReady);
      heroImg.addEventListener('error', function () { heroImg.remove(); });
    }
  }
  var vid = document.getElementById('heroVideo');
  if (vid && !reduceMotion) {
    vid.addEventListener('canplay', function () {
      vid.classList.add('is-ready');
      var p = vid.play();
      if (p && p.catch) p.catch(function () { /* autoplay geblokkeerd → canvas blijft */ });
    });
    vid.addEventListener('error', function () { vid.remove(); }, true);
  } else if (vid) {
    vid.remove();
  }

  /* ---------- contactformulier → e-mail ---------- */
  var form = document.getElementById('contactForm');
  if (form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = function (id) { return (document.getElementById(id) || {}).value || ''; };
      var subject = 'Aanvraag AI-Quickscan — ' + v('f-bedrijf');
      var body = 'Naam: ' + v('f-naam') +
        '\nBedrijf: ' + v('f-bedrijf') +
        '\nE-mail: ' + v('f-email') +
        '\nMedewerkers: ' + v('f-grootte') +
        '\n\nWaar verliest u tijd aan?\n' + v('f-bericht');
      location.href = 'mailto:info@stroomlijn.ai?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
      var note = document.getElementById('formNote');
      if (note) note.textContent = 'Uw e-mailprogramma opent met het ingevulde bericht. Verstuur die e-mail om de aanvraag af te ronden.';
    });
  }

  /* jaar in footer */
  $$('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();
