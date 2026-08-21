import manifest from "./releases.json";

/**
 * De downloads van de bureaubladapplicatie.
 *
 * ============================================================================
 * WAAROM DIT UIT EEN MANIFEST KOMT EN NIET UIT DEZE BRONCODE
 * ============================================================================
 *
 * Omdat een bestandsnaam die met de hand in een pagina staat, de eerstvolgende
 * 404 is. De installer heet `Stroomlijn_1.0.0_x64-setup.exe` omdat Tauri hem zo
 * noemt, en die naam draagt het versienummer — dus bij elke release verandert
 * hij. Een hardgecodeerde link is één release lang goed.
 *
 * `releases.json` wordt door CI geschreven uit de bestanden die werkelijk
 * gebouwd zijn, met de SHA-256 die diezelfde build berekende. Er staat dus per
 * definitie niets in wat niet bestaat.
 *
 * ============================================================================
 * WAAROM LEEG EEN GELDIGE TOESTAND IS
 * ============================================================================
 *
 * Dezelfde regel als bij `HAS_PORTAL` in `portal.ts`, en om dezelfde reden:
 * W-05. De site had ooit een "Inloggen" in de navigatie terwijl er geen portaal
 * was. Dat is niet opgelost door de knop terug te zetten, maar door hem te laten
 * afhangen van of het ding er is.
 *
 * Er is nog nooit een installer gebouwd — zie `docs/04_technical/desktop_app.md`
 * — dus `bestanden` is leeg en de pagina zegt dat. Geen datum, geen "binnenkort".
 */

export type Platform = "windows" | "linux";

export interface ReleaseBestand {
  readonly platform: Platform;
  /** `NSIS`, `MSI`, `AppImage`, `deb` — wat de gebruiker kiest. */
  readonly soort: string;
  readonly bestandsnaam: string;
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
  /**
   * Is dit bestand ondertekend?
   *
   * Bij `false` waarschuwt de pagina dat Windows SmartScreen ertussen komt. Dat
   * is geen kleine lettertjes: een boekhouder die "Toch uitvoeren" moet
   * aanklikken zonder dat iemand het heeft aangekondigd, klikt terecht weg.
   */
  readonly ondertekend: boolean;
}

interface Manifest {
  readonly versie: string | null;
  readonly uitgebrachtOp: string | null;
  readonly bestanden: readonly ReleaseBestand[];
}

const gelezen = manifest as unknown as Manifest;

export const RELEASE = {
  versie: gelezen.versie,
  uitgebrachtOp: gelezen.uitgebrachtOp,
  bestanden: gelezen.bestanden ?? [],
} as const;

/** Valt er iets te downloaden? Elke plek die een knop toont, hoort dit te vragen. */
export const HEEFT_DOWNLOADS: boolean = RELEASE.bestanden.length > 0;

/** Staat er minstens één onondertekend bestand tussen? Dan hoort de waarschuwing erbij. */
export const HEEFT_ONONDERTEKEND: boolean = RELEASE.bestanden.some((b) => !b.ondertekend);

const PLATFORMNAAM: Record<Platform, string> = {
  windows: "Windows",
  linux: "Linux",
};

export function platformNaam(platform: Platform): string {
  return PLATFORMNAAM[platform];
}

/**
 * Welk platform kijkt hier mee?
 *
 * `navigator.userAgentData` waar de browser hem heeft, anders de user agent —
 * en bij twijfel **niets**. Verkeerd raden betekent een Linux-gebruiker een
 * `.exe` als eerste voorschotelen, en dat leest als een site die niet oplet.
 * Alle platforms staan sowieso onder elkaar; dit bepaalt alleen de volgorde.
 *
 * Draait ook tijdens het prerenderen, waar geen `navigator` bestaat. Vandaar de
 * controle: zonder die regel valt de hele build om op een `ReferenceError`.
 */
export function vermoedelijkPlatform(): Platform | null {
  if (typeof navigator === "undefined") return null;

  const hints = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const bron = (hints?.platform ?? navigator.userAgent ?? "").toLowerCase();

  if (bron.includes("win")) return "windows";
  if (bron.includes("linux") || bron.includes("x11")) return "linux";
  return null;
}

/** Bytes in iets dat een mens leest. Eén decimaal: meer suggereert precisie die niemand nodig heeft. */
export function leesbareGrootte(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.round(bytes / 1024)} kB`;
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}
