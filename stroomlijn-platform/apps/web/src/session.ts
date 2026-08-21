import { useQuery } from '@tanstack/react-query';
import { api, type MeResponse } from './api.js';

/**
 * Wie er is ingelogd, en wat hij mag.
 *
 * Dit stond op drie plaatsen los in de schermen, en op een vierde plek werd het
 * als prop doorgegeven. Sinds de zijbalk nog maar zes bestemmingen heeft en de
 * rest achter tabbladen zit, moet ook elk tabblad weten of het getoond mag
 * worden — en dan is doorgeven een keten van vier lagen diep.
 *
 * Het kost geen extra verzoek: dezelfde `queryKey` als het raamwerk en het
 * overzicht al gebruiken, dus react-query levert de gecachete waarde.
 */
export interface Session {
  readonly data: MeResponse | undefined;
  readonly scopes: readonly string[];
  readonly role: string;
  /** Eigenaar of beheerder — de twee rollen die iets mogen wijzigen dat geld kost. */
  readonly isAdmin: boolean;
  readonly can: (scope: string) => boolean;
}

export function useSession(): Session {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/api/auth/me') });
  const scopes = me.data?.scopes ?? [];
  const role = me.data?.role ?? '';
  return {
    data: me.data,
    scopes,
    role,
    isAdmin: role === 'owner' || role === 'admin',
    can: (scope) => scopes.includes(scope),
  };
}
