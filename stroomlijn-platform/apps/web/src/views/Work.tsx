import { useQuery } from '@tanstack/react-query';
import { api, type Approval } from '../api.js';
import { useSession } from '../session.js';
import { PageHeader, Tabs, type TabDefinition } from '../components/ui.js';
import { Approvals } from './Approvals.js';
import { Exceptions, exceptionsKey, fetchExceptions } from './Exceptions.js';
import { Executions } from './Executions.js';
import type { HubProps } from './screen.js';

/**
 * Verwerkingen & taken — de werkplek.
 *
 * Hier stonden drie bestemmingen in de zijbalk: "Verwerkingen", "Uitzonderingen"
 * en "Goedkeuringen". Alle drie even zwaar aangezet, alle drie even ver van
 * elkaar, terwijl ze samen één vraag beantwoorden: *wat heeft het platform
 * gedaan, en wat wil het van mij?*
 *
 * Dat is één werkplek met drie filters. De volgorde van de tabbladen is de
 * volgorde van urgentie omgekeerd — "Alle" staat vooraan omdat dat de
 * standaardstand is, maar de twee die om aandacht vragen dragen een getal, en
 * dat getal is wat je ziet voordat je iets leest.
 *
 * Elk tabblad houdt zijn oude adres. `/uitzonderingen` in een bladwijzer of een
 * e-mail komt hier uit, op het juiste tabblad, en de terugknop loopt tussen de
 * tabbladen door. Dat is de reden dat dit een <nav> is en geen `role="tablist"`.
 */
export function Work(props: HubProps): JSX.Element {
  const { can } = useSession();

  /*
   * De twee tellingen komen uit dezelfde verzoeken die de tabbladen zelf doen.
   * Ze staan hier omdat het getal zichtbaar moet zijn vóórdat je het tabblad
   * opent — dat is het hele nut ervan — en `staleTime` voorkomt dat de teller
   * en de lijst elkaar in de haren vliegen.
   */
  const approvals = useQuery({
    queryKey: ['approvals', false],
    queryFn: () => api<Approval[]>('/api/approvals?limit=100&status=pending'),
    enabled: can('approvals:read'),
    staleTime: 30_000,
    retry: false,
  });
  const exceptions = useQuery({
    queryKey: exceptionsKey(false),
    queryFn: () => fetchExceptions(false),
    enabled: can('approvals:read'),
    staleTime: 30_000,
    retry: false,
  });

  const openApprovals = (approvals.data ?? []).filter((entry) => entry.status === 'pending').length;
  const openExceptions = (exceptions.data?.items ?? []).length;

  const tabs: TabDefinition[] = [];
  if (can('executions:read')) {
    tabs.push({ id: 'alle', label: 'Alle', path: '/executies' });
  }
  if (can('approvals:read')) {
    tabs.push({
      id: 'uitzonderingen',
      label: 'Uitzonderingen',
      path: '/uitzonderingen',
      count: openExceptions,
      attention: true,
    });
    tabs.push({
      id: 'goedkeuringen',
      label: 'Goedkeuringen',
      path: '/goedkeuringen',
      count: openApprovals,
      attention: true,
    });
  }

  const active = tabs.find((tab) => tab.path === props.path) ?? tabs[0];

  return (
    <>
      <PageHeader title={props.destination.title} description={props.destination.description} />
      {tabs.length > 1 && (
        <Tabs
          label="Onderdelen van verwerkingen en taken"
          tabs={tabs}
          activeId={active?.id ?? ''}
          onSelect={(tab) => props.navigate(tab.path)}
        />
      )}
      {active?.id === 'alle' && <Executions />}
      {active?.id === 'uitzonderingen' && <Exceptions />}
      {active?.id === 'goedkeuringen' && <Approvals />}
    </>
  );
}
