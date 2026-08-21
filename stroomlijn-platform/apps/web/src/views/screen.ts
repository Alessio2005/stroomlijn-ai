/**
 * Wat een scherm van het raamwerk krijgt.
 *
 * De titel en de omschrijving staan in de bestemmingentabel van App.tsx en niet
 * in het scherm zelf. Dat is met opzet: de zijbalk, de bovenbalk en de
 * paginakop tonen alle drie dezelfde woorden, en die op drie plaatsen
 * overtypen is de manier waarop ze uit elkaar gaan lopen.
 */
export interface ScreenMeta {
  readonly title: string;
  readonly description: string;
}

/**
 * Een knooppunt: een scherm met tabbladen die elk een eigen adres hebben.
 *
 * Het pad en `navigate` komen van boven mee in plaats van uit een eigen
 * `useRoute()`. Eén abonnement op de adresbalk per scherm is genoeg, en zo kan
 * er geen tweede ontstaan die net een tel achterloopt.
 */
export interface HubProps {
  readonly destination: ScreenMeta;
  readonly path: string;
  readonly navigate: (to: string, options?: { replace?: boolean }) => void;
}
