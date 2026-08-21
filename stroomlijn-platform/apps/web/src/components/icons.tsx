/**
 * De iconenset van het dashboard.
 *
 * Eén raster (16), één lijndikte (1,5), één betekenis per vorm. Ze stonden
 * onderaan App.tsx omdat het menu de enige plek was die ze gebruikte; sinds de
 * instellingen een eigen subnavigatie hebben, gebruiken twee bestanden dezelfde
 * vormen en hoort de set op een eigen plek te staan.
 *
 * Waarom geen icoonpakket: het zijn er achttien, ze veranderen nooit, en elk
 * pakket dat je toevoegt is een afhankelijkheid die iemand moet bijhouden én
 * een bundel die iedereen bij het inloggen ophaalt. Wat een pakket wél zou
 * geven — een consistente taal — is hier een afspraak in plaats van een
 * dependency.
 *
 * `aria-hidden` staat op alles. Een icoon náást een label voegt voor een
 * schermlezer niets toe; een icoon zónder label hoort een `.sr-only`-tekst
 * naast zich te hebben, niet een `title` in de SVG.
 */

type IconProps = { readonly size?: number };

function svgProps(size: number | undefined): {
  width: number;
  height: number;
  viewBox: string;
  fill: 'none';
  'aria-hidden': 'true';
} {
  const value = size ?? 16;
  return { width: value, height: value, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' };
}

export function IconMenu(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Overzicht. */
export function IconGrid(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <rect x="2" y="2" width="5" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9" y="2" width="5" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="2" y="9" width="5" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9" y="9" width="5" height="5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** Verwerkingen en taken: alles wat binnenkomt en langs iemand moet. */
export function IconTray(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path
        d="M2 9.5h2.8l.8 1.6h4.8l.8-1.6H14M2 9.5 3.6 3.4h8.8L14 9.5v3.1a.9.9 0 0 1-.9.9H2.9a.9.9 0 0 1-.9-.9V9.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Koppelingen. */
export function IconLink(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path
        d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.9.9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M9.4 6.6a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.9-.9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Workflows. */
export function IconFlow(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <rect x="1.8" y="2" width="5" height="4" rx="1.3" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9.2" y="10" width="5" height="4" rx="1.3" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.3 6v4a2 2 0 0 0 2 2h2.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Reconciliatie: twee administraties tegen elkaar. */
export function IconScale(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path d="M8 2.8v10.4M4.4 13.2h7.2M3 5.6h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M3 5.6 1.4 9.2h3.2L3 5.6ZM13 5.6l-1.6 3.6h3.2L13 5.6Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconGear(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <circle cx="8" cy="8" r="2.4" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M8 1.7v1.5M8 12.8v1.5M14.3 8h-1.5M3.2 8H1.7M12.5 3.5l-1.1 1.1M4.6 11.4l-1.1 1.1M12.5 12.5l-1.1-1.1M4.6 4.6 3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconTeam(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <circle cx="6" cy="5.4" r="2.4" stroke="currentColor" strokeWidth="1.5" />
      <path d="M1.9 13.2c0-2.3 1.8-3.8 4.1-3.8s4.1 1.5 4.1 3.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M11 3.4a2.2 2.2 0 0 1 0 4M12.2 9.7c1.3.4 2.2 1.5 2.2 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconCard(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <rect x="1.5" y="3.2" width="13" height="9.6" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M1.5 6.6h13" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.2 10h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconShield(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path
        d="M8 1.8 13 3.6v4.1c0 3.1-2.1 5.5-5 6.5-2.9-1-5-3.4-5-6.5V3.6L8 1.8Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="m5.9 8.1 1.5 1.5 2.8-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconList(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path d="M5.5 4h9M5.5 8h9M5.5 12h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="2.4" cy="4" r="1" fill="currentColor" />
      <circle cx="2.4" cy="8" r="1" fill="currentColor" />
      <circle cx="2.4" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

export function IconHeart(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path
        d="M8 13.2S2.3 9.9 2.3 6.2A3 3 0 0 1 8 4.9a3 3 0 0 1 5.7 1.3c0 3.7-5.7 7-5.7 7Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Templates: kant-en-klaar. */
export function IconSpark(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path
        d="M8 1.6 9.4 5.9 13.7 7.3 9.4 8.7 8 13l-1.4-4.3L2.3 7.3 6.6 5.9 8 1.6Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Uitzonderingen: iets dat aandacht vraagt. */
export function IconFlag(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path d="M4 14V2.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4 3.1h6.6l-1.2 2.3 1.2 2.3H4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export function IconCheck(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <circle cx="8" cy="8" r="6.3" stroke="currentColor" strokeWidth="1.5" />
      <path d="m5.4 8.2 1.9 1.9 3.4-3.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Verwerkingen: het hartslagje van de motor. */
export function IconPulse(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path
        d="M1.5 8h3l2-4.5L9 12l1.8-4H14.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Wijst omhoog of omlaag afhankelijk van waar het menu opengaat. */
export function IconChevronUpDown(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path d="m5.5 6.5 2.5-2.5 2.5 2.5M5.5 9.5 8 12l2.5-2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconLogout(props: IconProps): JSX.Element {
  return (
    <svg {...svgProps(props.size)}>
      <path d="M6.2 13.5H3.4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h2.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M10.4 10.6 13 8l-2.6-2.6M12.6 8H6.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
