/**
 * De hele iconenset van de site. Elf vormen, allemaal inline SVG.
 *
 * Dit verving lucide-react (W-25). De site gebruikt te weinig iconen om een
 * pakket te rechtvaardigen, en inline SVG kost geen extra request en geen
 * runtime-wrapper.
 */
type P = { size?: number; className?: string };

const svg = (d: React.ReactNode, size: number, className?: string) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className={className}
  >
    {d}
  </svg>
);

export const ArrowRight = ({ size = 16, className }: P) =>
  svg(
    <>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </>,
    size,
    className
  );

export const ArrowUpRight = ({ size = 15, className }: P) =>
  svg(
    <>
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </>,
    size,
    className
  );

export const ArrowDown = ({ size = 15, className }: P) =>
  svg(
    <>
      <path d="M12 5v14" />
      <path d="m6 13 6 6 6-6" />
    </>,
    size,
    className
  );

export const ChevronRight = ({ size = 16, className }: P) =>
  svg(<path d="m9 6 6 6-6 6" />, size, className);

export const ChevronDown = ({ size = 13, className }: P) =>
  svg(<path d="m6 9 6 6 6-6" />, size, className);

export const Check = ({ size = 15, className }: P) =>
  svg(<path d="m4 12.5 5 5L20 6.5" />, size, className);

export const Close = ({ size = 20, className }: P) =>
  svg(
    <>
      <path d="M6 6 18 18" />
      <path d="M18 6 6 18" />
    </>,
    size,
    className
  );

export const Menu = ({ size = 20, className }: P) =>
  svg(
    <>
      <path d="M3 7h18" />
      <path d="M3 12h18" />
      <path d="M3 17h18" />
    </>,
    size,
    className
  );

export const Alert = ({ size = 13, className }: P) =>
  svg(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5" />
      <path d="M12 16.4h.01" />
    </>,
    size,
    className
  );

export const Mail = ({ size = 17, className }: P) =>
  svg(
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="1.5" />
      <path d="m3 6.5 9 6 9-6" />
    </>,
    size,
    className
  );

export const Shield = ({ size = 18, className }: P) =>
  svg(
    <>
      <path d="M12 2.8 20 6v6c0 4.6-3.3 7.9-8 9.2-4.7-1.3-8-4.6-8-9.2V6z" />
      <path d="m9 12 2 2 4-4" />
    </>,
    size,
    className
  );

export const Plus = ({ size = 16, className }: P) =>
  svg(
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>,
    size,
    className
  );

/**
 * Het woordmerk: drie licht gebogen stroken die samenkomen (ideas.md). Inline,
 * zodat er geen request en geen kapot-beeldtoestand bestaat (W-01).
 */
export const Mark = ({ size = 30, className }: P) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    focusable="false"
    className={className}
  >
    <g stroke="currentColor" strokeWidth="5" strokeLinecap="round">
      <path d="M12 21C30 21 38 30 53 31.4" />
      <path d="M12 32h32" />
      <path d="M12 43c18 0 26-9 41-10.4" />
    </g>
  </svg>
);
