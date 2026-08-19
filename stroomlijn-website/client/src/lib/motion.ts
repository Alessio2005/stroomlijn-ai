/**
 * Eén scroll-lus en één observer-pool voor de hele site.
 *
 * Versie A had de goede vorm — alle scroll-afhankelijke animatie in één
 * `tick()` — maar dat was mogelijk omdat het één bestand was. In React is de
 * verleiding om per component een `requestAnimationFrame` te starten; met vijf
 * zulke componenten op één pagina leest de browser vijf keer per frame de
 * layout. Vandaar deze module: componenten registreren werk, ze plannen het
 * niet zelf.
 *
 * Regels die hier worden afgedwongen:
 *   - de lus leest layout één keer per frame en schrijft daarna alleen
 *     `transform` en `opacity`;
 *   - niets draait wanneer het element buiten beeld is of het tabblad verborgen;
 *   - met `prefers-reduced-motion: reduce` draait de lus helemaal niet en
 *     krijgt elke deelnemer meteen zijn eindtoestand.
 */

type ScrollJob = {
  el: Element;
  /** p is 0..1 voortgang; wordt alleen aangeroepen als het element in beeld is. */
  run: (p: number, viewportHeight: number) => void;
  /** Eindtoestand bij reduced motion of zonder JavaScript-animatie. */
  rest: () => void;
  visible: boolean;
};

const jobs = new Set<ScrollJob>();
let frameRequested = false;
let visibilityObserver: IntersectionObserver | null = null;
let started = false;

export const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

function tick() {
  frameRequested = false;
  if (document.hidden) return;
  const vh = window.innerHeight;
  for (const job of jobs) {
    if (!job.visible) continue;
    const rect = job.el.getBoundingClientRect();
    const total = Math.max((job.el as HTMLElement).offsetHeight - vh, 1);
    job.run(clamp(-rect.top / total), vh);
  }
}

function request() {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(tick);
}

function start() {
  if (started) return;
  started = true;
  window.addEventListener("scroll", request, { passive: true });
  window.addEventListener("resize", request);
  document.addEventListener("visibilitychange", request);
  visibilityObserver = new IntersectionObserver(
    entries => {
      for (const e of entries) {
        for (const job of jobs) {
          if (job.el === e.target) job.visible = e.isIntersecting;
        }
      }
      request();
    },
    { rootMargin: "120px 0px" }
  );
  request();
}

/** Registreer scroll-gestuurd werk. Geeft een opzegfunctie terug. */
export function onScrollProgress(
  el: Element,
  run: ScrollJob["run"],
  rest: ScrollJob["rest"]
) {
  if (prefersReducedMotion()) {
    rest();
    return () => {};
  }
  const job: ScrollJob = { el, run, rest, visible: false };
  jobs.add(job);
  start();
  visibilityObserver!.observe(el);
  return () => {
    visibilityObserver?.unobserve(el);
    jobs.delete(job);
  };
}

/* ------------------------------------------------------------------ */
/* Reveal-pool: één observer voor elk [data-reveal]-element op de pagina */
/* ------------------------------------------------------------------ */

let revealObserver: IntersectionObserver | null = null;

function revealPool() {
  if (revealObserver) return revealObserver;
  revealObserver = new IntersectionObserver(
    entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-in");
        revealObserver!.unobserve(e.target);
      }
    },
    { threshold: 0.12, rootMargin: "0px 0px -8% 0px" }
  );
  return revealObserver;
}

/**
 * Zet het element in de onthul-pool. Bij reduced motion — of wanneer
 * IntersectionObserver ontbreekt — wordt het meteen zichtbaar gemaakt.
 */
export function observeReveal(el: Element) {
  if (prefersReducedMotion() || !("IntersectionObserver" in window)) {
    el.classList.add("is-in");
    return () => {};
  }
  const io = revealPool();
  io.observe(el);
  return () => io.unobserve(el);
}

/** Eenmalige trigger wanneer een element voldoende in beeld komt. */
export function onceInView(el: Element, run: () => void, threshold = 0.55) {
  if (prefersReducedMotion() || !("IntersectionObserver" in window)) {
    run();
    return () => {};
  }
  const io = new IntersectionObserver(
    entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        run();
        io.disconnect();
      }
    },
    { threshold }
  );
  io.observe(el);
  return () => io.disconnect();
}
