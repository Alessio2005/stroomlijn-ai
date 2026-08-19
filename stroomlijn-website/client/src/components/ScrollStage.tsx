/**
 * De scroll-gestuurde mechanismen uit versie A, elk aangesloten op de ene
 * scheduler in lib/motion.ts. Geen enkel component roept hier zelf
 * `requestAnimationFrame` aan (§6 regel 1).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { clamp, onScrollProgress, prefersReducedMotion } from "@/lib/motion";

/* ------------------------------------------------------------------ */
/* Zoomtoneel — site.js:195, site.css:352                              */
/* ------------------------------------------------------------------ */

/**
 * Sticky vlak dat tijdens het scrollen op het object inzoomt terwijl de
 * bijschriften wisselen. In versie A zoomde dit in op een verzonnen
 * "Control Room"-dashboard met bedachte cijfers; hier is het het
 * afletteroverzicht zelf (§5.4).
 *
 * Rusttoestand — zonder JavaScript of met reduced motion — is het eindbeeld:
 * volledig ingezoomd, eerste bijschrift zichtbaar.
 */
export function ZoomStage({
  head,
  children,
  captions,
}: {
  head: ReactNode;
  children: ReactNode;
  captions: string[];
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const obj = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const w = wrap.current;
    const o = obj.current;
    if (!w || !o) return;

    return onScrollProgress(
      w,
      p => {
        const zin = clamp(p / 0.45);
        const e = 1 - Math.pow(1 - zin, 3);
        o.style.setProperty("--zs", (0.72 + e * 0.28).toFixed(4));
        o.style.setProperty("--zy", ((1 - e) * 46).toFixed(2) + "px");
        o.classList.toggle("is-playing", p > 0.18);
        if (headRef.current) {
          headRef.current.style.opacity = String(1 - clamp((p - 0.3) / 0.2) * 0.45);
        }
        const idx = Math.min(
          captions.length - 1,
          Math.floor(clamp((p - 0.32) / 0.6, 0, 0.999) * captions.length)
        );
        setActive(p > 0.28 ? idx : 0);
      },
      () => {
        o.style.setProperty("--zs", "1");
        o.style.setProperty("--zy", "0px");
        o.classList.add("is-playing");
        setActive(0);
      }
    );
  }, [captions.length]);

  return (
    <div className="zoom-wrap" ref={wrap}>
      <div className="zoom-sticky">
        <div className="zoom-head" ref={headRef}>
          {head}
        </div>
        <div className="zoom-obj" ref={obj}>
          {children}
        </div>
        <div className="zoom-caption">
          {captions.map((c, i) => (
            <p key={c} className={i === active ? "is-on" : ""} aria-hidden={i !== active}>
              {c}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tijdlijnvoortgang — site.js:231                                     */
/* ------------------------------------------------------------------ */

export type Step = { number: string; title: string; body: string };

/**
 * De vier stappen van de control loop, met een lijn die meeloopt met de scroll.
 * `--tp` stuurt de hoogte van de gevulde lijn; `.is-on` licht de stap op zodra
 * die de leeslijn passeert.
 */
export function Timeline({ steps }: { steps: Step[] }) {
  const root = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = Array.from(el.querySelectorAll<HTMLElement>(".tl-item"));

    return onScrollProgress(
      el,
      (_p, vh) => {
        const rect = el.getBoundingClientRect();
        const progress = clamp((vh * 0.72 - rect.top) / rect.height);
        el.style.setProperty("--tp", progress.toFixed(4));
        for (const item of items) {
          item.classList.toggle("is-on", item.getBoundingClientRect().top < vh * 0.72);
        }
      },
      () => {
        el.style.setProperty("--tp", "1");
        for (const item of items) item.classList.add("is-on");
      }
    );
  }, []);

  return (
    <ol className="timeline" data-timeline="" ref={root}>
      {steps.map(step => (
        <li className="tl-item" key={step.number}>
          <span className="tl-mark" aria-hidden="true" />
          <span className="tl-number">{step.number}</span>
          <h3>{step.title}</h3>
          <p>{step.body}</p>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/* Kinetische typografie — site.js:147 en :223                          */
/* ------------------------------------------------------------------ */

/**
 * Eén uitspraak die woord voor woord oplicht tijdens het scrollen. Eén sectie
 * op de hele site, en niet meer (§2). Het splitsen gebeurt bij het monteren,
 * niet in de lus.
 */
export function KineticStatement({ text, accent }: { text: string; accent?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const words = text.split(/\s+/);
  const accentWords = accent ? accent.split(/\s+/) : [];
  const all = [...words, ...accentWords];

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const spans = Array.from(el.querySelectorAll<HTMLElement>(".w"));

    return onScrollProgress(
      el,
      p => {
        const n = Math.floor(p * (spans.length + 2));
        spans.forEach((w, i) => w.classList.toggle("is-lit", i < n));
      },
      () => spans.forEach(w => w.classList.add("is-lit"))
    );
  }, []);

  return (
    <div className="kinetic-wrap" ref={wrap}>
      <div className="kinetic-sticky">
        <p className="kinetic-words">
          {all.map((w, i) => (
            <span key={`${w}-${i}`} className={`w${i >= words.length ? " w--accent" : ""}`}>
              {w}{" "}
            </span>
          ))}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Marquee — index.html:110, site.css:290                              */
/* ------------------------------------------------------------------ */

/**
 * Draagt echte informatie: de systemen waarmee gekoppeld wordt. Het spoor
 * staat er twee keer voor een naadloze lus, is `aria-hidden` omdat dezelfde
 * namen als tekst onder de band staan, en staat stil bij reduced motion.
 */
export function Marquee({ items }: { items: string[] }) {
  const track = [...items, ...items];
  return (
    <div className="marquee" aria-hidden="true">
      <div className="marquee-track">
        {track.map((item, i) => (
          <span key={`${item}-${i}`}>
            <i />
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Accordeon — site.js:257                                             */
/* ------------------------------------------------------------------ */

/**
 * Gebouwd op <details>/<summary>.
 *
 * Het prompt vroeg om de Radix-accordeon, maar die rendert dicht en laat zich
 * zonder JavaScript niet openen — en §6 regel 4 eist dat elke tekst zonder
 * JavaScript bereikbaar blijft. `<details>` geeft toetsenbordbediening,
 * `aria-expanded` en openklappen door de browser zelf, zonder script en zonder
 * pakket. De maxHeight-in-pixels aanpak van versie A is bewust niet overgenomen:
 * die knipt tekst af zodra het venster smaller wordt.
 */
export function Faq({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <div className="faq">
      {items.map(item => (
        <details className="faq-item" key={item.q}>
          <summary>
            <span>{item.q}</span>
            <i aria-hidden="true" />
          </summary>
          <div className="faq-answer">{item.a}</div>
        </details>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Hero-parallax — site.js:139                                         */
/* ------------------------------------------------------------------ */

/** Laat de heroteksten wegzakken tijdens het scrollen. Alleen transform en opacity. */
export function useHeroParallax<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    const section = el.closest("section") ?? el;
    return onScrollProgress(
      section,
      (_p, vh) => {
        const y = window.scrollY;
        const hp = clamp(y / (vh * 0.9));
        el.style.transform = `translate3d(0, ${(hp * 54).toFixed(1)}px, 0)`;
        el.style.opacity = String(clamp(1 - hp * 1.15));
      },
      () => {
        el.style.transform = "";
        el.style.opacity = "";
      }
    );
  }, []);
  return ref;
}
