/**
 * Echte <img> met srcset in plaats van een background-image.
 *
 * Versie A en versie B zetten hun beeld allebei via CSS neer, en een
 * `background-image` kan geen responsieve bronnen aanbieden: een telefoon
 * downloadt dan hetzelfde bestand als een 4K-scherm (W-21). Daarom staat elk
 * paginabeeld hier, met breedtes, formaatterugval en een vaste
 * beeldverhouding zodat er niets verschuift.
 */
const WIDTHS = [640, 960, 1280, 1920, 2560, 3840];

/** Verhouding van de gegenereerde varianten; zie scripts/build-images.mjs. */
const RATIO: Record<string, string> = {
  "home-hero": "3840 / 2015",
  "home-model": "3840 / 2367",
  "home-exception": "3840 / 2368",
  "home-cta": "3840 / 2184",
  "hero-hoe-het-werkt": "3840 / 2166",
  "hero-uitzonderingen": "3840 / 2565",
  "hero-integraties": "3840 / 2870",
  "hero-beveiliging": "3840 / 2806",
};

const srcset = (slot: string, ext: string) =>
  WIDTHS.map(w => `/img/${slot}-${w}.${ext} ${w}w`).join(", ");

type Props = {
  slot: keyof typeof RATIO | string;
  /** Leeg voor decoratieve achtergronden; beschrijvend Nederlands als het informatie draagt. */
  alt: string;
  /** Alleen waar voor het LCP-beeld: geen lazy loading, hoge prioriteit. */
  priority?: boolean;
  sizes?: string;
  className?: string;
};

export function Picture({
  slot,
  alt,
  priority = false,
  sizes = "100vw",
  className,
}: Props) {
  return (
    <picture>
      <source type="image/avif" srcSet={srcset(slot, "avif")} sizes={sizes} />
      <source type="image/webp" srcSet={srcset(slot, "webp")} sizes={sizes} />
      <img
        src={`/img/${slot}-1280.jpg`}
        srcSet={srcset(slot, "jpg")}
        sizes={sizes}
        alt={alt}
        className={className}
        loading={priority ? "eager" : "lazy"}
        decoding={priority ? "sync" : "async"}
        fetchPriority={priority ? "high" : undefined}
        style={{ aspectRatio: RATIO[slot] ?? "16 / 9" }}
      />
    </picture>
  );
}

/**
 * Volvlaks achtergrondbeeld achter een donkere sectie. De gradient staat als
 * aparte laag over het beeld heen — lichter dan de overlays van versie B, die
 * bestonden om een ontbrekend beeld te verbergen (§7.2 stap 3).
 */
export function Backdrop({
  slot,
  className = "",
  priority = false,
}: {
  slot: string;
  className?: string;
  priority?: boolean;
}) {
  return (
    <div className={`backdrop ${className}`} aria-hidden="true">
      <Picture slot={slot} alt="" priority={priority} sizes="100vw" />
      <span className="backdrop__veil" />
    </div>
  );
}

/** Het <link rel=preload> voor het LCP-beeld, gebruikt door de prerender. */
export const heroPreload = (slot: string, sizes: string) => ({
  imagesrcset: srcset(slot, "avif"),
  imagesizes: sizes,
});
