import type { ReactNode } from "react";
import { Backdrop } from "@/components/Picture";

/**
 * Subpagina-hero. Een donker veld moet een beeld of een verlicht paneel
 * bevatten — nooit vlakke kleur (§5.3). Zonder `image` wordt de hero licht.
 */
export function PageHero({
  eyebrow,
  title,
  intro,
  image,
}: {
  eyebrow: string;
  title: ReactNode;
  intro: string;
  image?: string;
}) {
  return (
    <section className={`page-hero ${image ? "" : "page-hero--paper"}`}>
      {image && <Backdrop slot={image} priority />}
      <div className="shell page-hero__inner">
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{intro}</p>
      </div>
    </section>
  );
}
