import { PageHeader, Tabs, type TabDefinition } from '../components/ui.js';
import { Templates } from './Templates.js';
import { Workflows } from './Workflows.js';
import type { HubProps } from './screen.js';

/**
 * Workflows en templates onder één kop.
 *
 * Een template is geen apart onderwerp maar een startpunt: het is een workflow
 * die iemand anders al voor je heeft getekend. Ze stonden als twee losse
 * bestemmingen in de zijbalk, wat betekende dat je "Templates" moest kennen om
 * te weten dat je niet vanaf nul hoeft te beginnen.
 *
 * Nu staat het naast de lijst met wat je al hebt draaien — de plek waar je
 * bent op het moment dat de vraag "kan dit ook automatisch?" opkomt.
 */
export function Automation(props: HubProps & { onOpenEditor?: (id: string | null) => void }): JSX.Element {
  const tabs: readonly TabDefinition[] = [
    { id: 'workflows', label: 'Uw workflows', path: '/workflows' },
    { id: 'templates', label: 'Kant-en-klaar', path: '/templates' },
  ];
  const active = tabs.find((tab) => tab.path === props.path) ?? tabs[0];

  return (
    <>
      <PageHeader title={props.destination.title} description={props.destination.description} />
      <Tabs
        label="Onderdelen van workflows"
        tabs={tabs}
        activeId={active?.id ?? 'workflows'}
        onSelect={(tab) => props.navigate(tab.path)}
      />
      {active?.id === 'workflows' && (
        <Workflows onOpenEditor={(id) => props.navigate(`/workflows/${id ?? 'nieuw'}`)} />
      )}
      {active?.id === 'templates' && (
        <Templates
          onOpenConnections={() => props.navigate('/koppelingen')}
          onOpenWorkflows={() => props.navigate('/workflows')}
        />
      )}
    </>
  );
}
