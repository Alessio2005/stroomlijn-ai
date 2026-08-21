/**
 * Black Current: grafietcanvas, zilveren lijnen, rustige Europese fintech-
 * typografie. Geen generieke SaaS-omlijsting, geen decoratieve kaarten.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ArrowUpRight, Close, Mark, Menu } from "@/components/Icons";
import { HAS_PORTAL, PORTAL } from "@/portal";
import { CONTACT_EMAIL } from "@/routes";

const navItems = [
  { href: "/hoe-het-werkt", label: "Hoe het werkt" },
  { href: "/uitzonderingen", label: "Uitzonderingen" },
  { href: "/integraties", label: "Integraties" },
  { href: "/prijzen", label: "Prijzen" },
  { href: "/beveiliging", label: "Beveiliging" },
];

function Brand({ onFooter = false }: { onFooter?: boolean }) {
  return (
    <Link href="/" className="brand" aria-label="Stroomlijn — naar de homepagina">
      <Mark size={onFooter ? 28 : 30} className="brand-mark" />
      <span>stroomlijn</span>
    </Link>
  );
}

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [location] = useLocation();
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setOpen(false), [location]);

  // Versie B liet het gesloten menu in de DOM staan, vergat de scroll-lock en
  // ving Escape niet af (W-18). Alle drie hier.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      // Focus blijft binnen het geopende menu.
      const focusable = panel.current.querySelectorAll<HTMLElement>("a[href], button");
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === toggle.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    panel.current?.querySelector<HTMLElement>("a[href]")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <header className={`site-header ${scrolled || open ? "site-header--solid" : ""}`}>
      <div className="shell header-inner">
        <Brand />
        <nav className="desktop-nav" aria-label="Hoofdnavigatie">
          {navItems.map(item => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={location === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="header-actions">
          {/*
            Alleen zichtbaar als er een portaal is om heen te gaan; zie
            portal.ts voor waarom dat een voorwaarde is en geen detail (W-05).
            Bewust een gewone <a> en geen wouter-<Link>: dit verlaat de site en
            is dus navigatie, geen route.
          */}
          {HAS_PORTAL && (
            <a className="header-login" href={PORTAL.inloggen}>
              Inloggen
            </a>
          )}
          <Link className="header-cta" href="/contact">
            Plan een gesprek <ArrowUpRight />
          </Link>
          <button
            ref={toggle}
            type="button"
            className="menu-toggle"
            onClick={() => setOpen(v => !v)}
            aria-label={open ? "Menu sluiten" : "Menu openen"}
            aria-expanded={open}
            aria-controls={panelId}
          >
            {open ? <Close /> : <Menu />}
          </button>
        </div>
      </div>

      {/* Gesloten staat het paneel niet in de DOM, dus ook niet in de tabvolgorde. */}
      {open && (
        <div className="mobile-nav" id={panelId} ref={panel}>
          <div className="shell mobile-nav-inner">
            {navItems.map((item, i) => (
              <Link
                key={item.href}
                href={item.href}
                style={{ transitionDelay: `${i * 40}ms` }}
                aria-current={location === item.href ? "page" : undefined}
              >
                {item.label}
                <ArrowUpRight size={18} />
              </Link>
            ))}
            <div className="mobile-nav-utility">
              <Link href="/over-ons">Over ons</Link>
              <Link href="/contact">Plan een gesprek</Link>
              {HAS_PORTAL && <a href={PORTAL.inloggen}>Inloggen</a>}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-current" aria-hidden="true" />
      <div className="shell footer-grid">
        <div className="footer-brand">
          <Brand onFooter />
          <p>
            Afletteren en uitzonderingen voor Nederlandse webshops. Nog geen klanten —
            we bouwen het eerste gesprek, niet het duizendste.
          </p>
        </div>
        <div>
          <h2>Product</h2>
          <Link href="/hoe-het-werkt">Hoe het werkt</Link>
          <Link href="/uitzonderingen">Uitzonderingen</Link>
          <Link href="/integraties">Integraties</Link>
          <Link href="/prijzen">Prijzen</Link>
          {HAS_PORTAL && <a href={PORTAL.inloggen}>Inloggen op het portaal</a>}
        </div>
        <div>
          <h2>Bedrijf</h2>
          <Link href="/beveiliging">Beveiliging</Link>
          <Link href="/over-ons">Over ons</Link>
          <Link href="/contact">Contact</Link>
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        </div>
        <div>
          <h2>Juridisch</h2>
          <Link href="/privacy">Privacyverklaring</Link>
          <Link href="/voorwaarden">Voorwaarden</Link>
          <Link href="/subverwerkers">Subverwerkers</Link>
        </div>
      </div>
      <div className="shell footer-base">
        <span>Stroomlijn · B.V. in oprichting</span>
        <span>Minder interface. Meer zekerheid.</span>
      </div>
    </footer>
  );
}

export function PageFrame({ children }: { children: ReactNode }) {
  return (
    <>
      {/* Versie B had geen skip-link; versie A wel (index.html:29). */}
      <a className="skip-link" href="#inhoud">
        Naar de inhoud
      </a>
      <SiteHeader />
      <main id="inhoud">{children}</main>
      <SiteFooter />
    </>
  );
}
