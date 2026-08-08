import { useCallback, useEffect, useState } from 'react';

/**
 * Adresbalk-navigatie zonder routerbibliotheek.
 *
 * Het dashboard heeft precies zeven schermen en geen geneste routes. Een
 * volwaardige router zou hier meer wegen dan hij oplevert; wat wél nodig is, is
 * dat `/register` een echt adres is dat je kunt delen en bookmarken, en dat de
 * terugknop van de browser werkt.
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
