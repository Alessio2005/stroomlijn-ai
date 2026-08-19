/**
 * De onthul- en telmechanismen uit versie A (`site.js:71` en `site.js:105`),
 * omgezet naar componenten die één gedeelde observer-pool gebruiken.
 *
 * Belangrijk: de rust-toestand is *zichtbaar*. De geprerenderde HTML toont alle
 * inhoud; JavaScript kiest daarna voor de geanimeerde toestand. Faalt het
 * script, dan mist de bezoeker een beweging — geen tekst (§6 regel 4).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { clamp, observeReveal, onceInView, prefersReducedMotion } from "@/lib/motion";

type RevealProps = {
  children: ReactNode;
  as?: "div" | "section" | "li" | "article" | "span";
  className?: string;
  /** Trapsgewijze vertraging binnen een groep, in ms. */
  delay?: number;
};

export function Reveal({ children, as = "div", className, delay = 0 }: RevealProps) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    return observeReveal(ref.current);
  }, []);
  const Tag = as as "div";
  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      data-reveal=""
      className={className}
      style={delay ? ({ "--d": `${delay}ms` } as React.CSSProperties) : undefined}
    >
      {children}
    </Tag>
  );
}

/** Zet `--d` op elk direct kind, zodat een rij in cascade binnenkomt. */
export function RevealGroup({
  children,
  className,
  step = 85,
}: {
  children: ReactNode[];
  className?: string;
  step?: number;
}) {
  return (
    <div className={className} data-stagger="">
      {children.map((child, i) => (
        <Reveal key={i} delay={i * step}>
          {child}
        </Reveal>
      ))}
    </div>
  );
}

const nl = new Intl.NumberFormat("nl-NL", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

type CounterProps = {
  to: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
};

/**
 * Telt op naar `to` zodra het cijfer in beeld komt. Kwartische easing, net als
 * versie A. Nederlandse opmaak komt van `Intl.NumberFormat`, niet van een
 * punt-naar-komma-vervanging: dat laatste gaat mis zodra er een duizendtal bij
 * komt (`1.284` werd `1,284`).
 */
export function Counter({ to, decimals = 0, prefix = "", suffix = "" }: CounterProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const format = useRef(
    decimals
      ? new Intl.NumberFormat("nl-NL", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })
      : nl
  );
  // De rusttoestand is de eindwaarde: zonder JavaScript staat het juiste
  // getal er al.
  const [value, setValue] = useState(to);

  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;
    return onceInView(
      el,
      () => {
        // Pas op nul zetten wanneer het tellen echt begint. Deed dit hierboven,
        // buiten de callback, dan bleef er een nul staan zodra de observer nooit
        // afgaat — en dan toont de pagina een getal dat niet klopt.
        setValue(0);
        const duration = 1600;
        let t0 = 0;
        const frame = (t: number) => {
          if (!t0) t0 = t;
          const p = clamp((t - t0) / duration);
          const eased = 1 - Math.pow(1 - p, 4);
          setValue(to * eased);
          if (p < 1) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      },
      0.6
    );
  }, [to]);

  return (
    <span ref={ref} className="tabular">
      {prefix}
      {format.current.format(value)}
      {suffix}
    </span>
  );
}
