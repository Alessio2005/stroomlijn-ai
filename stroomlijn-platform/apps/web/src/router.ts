import { useCallback, useEffect, useState } from 'react';

/**
 * Adresbalk-navigatie zonder routerbibliotheek.
 *
 * Hier stond "het dashboard heeft precies zeven schermen". Dat klopte twee fasen
 * lang niet meer: er zijn **zes bestemmingen in het menu en achttien
 * adresseerbare schermen** — zestien achter de menustructuur van `App.tsx`
 * (`DESTINATIONS` plus hun `owns`-lijsten), plus de editor op `/workflows/nieuw`
 * en `/workflows/<id>`. Daarnaast zeven schermen zónder sessie: het beginscherm,
 * inloggen, aanmelden en de vier adressen uit `PUBLIC_PATHS`. Een klein ding,
 * en precies het soort klein ding dat een lezer laat twijfelen aan de grote
 * dingen in hetzelfde bestand. Geteld uit `App.tsx` op 2026-08-20, niet uit het
 * geheugen.
 *
 * **Houdt de redenering nog stand?** Ja, en om een andere reden dan er stond.
 * Het argument was "weinig schermen". Dat argument is verlopen. Wat wél geldt:
 *
 *   - er is geen enkele **geneste** route — één niveau diep, met de tabbladen
 *     als eigen adres van hetzelfde scherm en niet als kindroute;
 *   - er zijn geen routeparameters behalve het workflow-id, en dat is één
 *     `startsWith` in `App.tsx`;
 *   - er is geen data loading, geen route-guard en geen code-splitsing die aan
 *     de router hangt — het lui laden zit in `App.tsx` en werkt op de
 *     bestemming, niet op het pad.
 *
 * Dit bestand is 55 regels. Een router die dat vervangt is een afhankelijkheid
 * met een eigen versiebeleid, eigen breaking changes en eigen kilobytes in een
 * bundel die iedereen bij het inloggen ophaalt. Groeit hier ooit een geneste
 * route of een guard uit, dán is die afweging anders — en dan is dit ook de
 * plek waar dat besluit hoort te komen te staan.
 *
 * `pushState` vuurt geen event af — alleen `popstate` doet dat, en die is voor
 * de terugknop. Daarom stuurt `navigate` zelf een event, zodat elk component dat
 * `useRoute` gebruikt meebeweegt.
 */

const ROUTE_EVENT = 'stroomlijn:navigate';

function currentPath(): string {
  const path = window.location.pathname.replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

export interface Route {
  readonly path: string;
  readonly navigate: (to: string, options?: { replace?: boolean }) => void;
}

export function useRoute(): Route {
  const [path, setPath] = useState(currentPath);

  useEffect(() => {
    const update = (): void => setPath(currentPath());
    window.addEventListener('popstate', update);
    window.addEventListener(ROUTE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(ROUTE_EVENT, update);
    };
  }, []);

  const navigate = useCallback((to: string, options: { replace?: boolean } = {}) => {
    if (to === currentPath()) return;
    if (options.replace === true) window.history.replaceState(null, '', to);
    else window.history.pushState(null, '', to);
    window.dispatchEvent(new Event(ROUTE_EVENT));
  }, []);

  return { path, navigate };
}

/** Navigeren buiten een component om, bijvoorbeeld vanuit de API-laag. */
export function navigateTo(to: string, options: { replace?: boolean } = {}): void {
  if (options.replace === true) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new Event(ROUTE_EVENT));
}
