import { lazy, Suspense } from 'react';
import { useSession } from '../session.js';
import {
  IconCard,
  IconGear,
  IconHeart,
  IconList,
  IconShield,
  IconTeam,
} from '../components/icons.js';
import { PageHeader, SkeletonBlock } from '../components/ui.js';
import { Settings } from './Settings.js';
import type { HubProps } from './screen.js';

/**
 * Instellingen — één bestemming, zes onderwerpen.
 *
 * Team, abonnement, activiteit, beveiliging en systeemstatus stonden als vijf
 * losse regels in de zijbalk, naast "Instellingen" dat vervolgens vooral naar
 * die vijf doorverwees. Een scherm waarvan de halve inhoud bestaat uit links
 * naar buurschermen is het symptoom, niet de oorzaak: de informatiearchitectuur
 * had geen laag tussen "het menu" en "een scherm".
 *
 * Die laag is dit. De vorm komt uit Systeeminstellingen op macOS: links de
 * onderwerpen, rechts het onderwerp. Onder 900px stapelt het en wordt de lijst
 * een horizontale strook boven de inhoud — dezelfde volgorde, dezelfde
 * adressen.
 *
 * Elk onderwerp houdt zijn eigen adres (`/team`, `/facturatie`, …), dus alles
 * wat ooit gedeeld of gebookmarkt is, blijft werken.
 */

/*
 * De vijf zware onderwerpen komen lui binnen. Wie zijn organisatienaam
 * aanpast, hoeft de facturatiecode en de auditlijst niet op te halen; dat was
 * hiervoor onvermijdelijk omdat elk onderwerp een eigen bestemming was en dus
 * hoe dan ook in de bundel zat.
 */
const Team = lazy(async () => ({ default: (await import('./Team.js')).Team }));
const Billing = lazy(async () => ({ default: (await import('./Billing.js')).Billing }));
const Security = lazy(async () => ({ default: (await import('./Security.js')).Security }));
const Activity = lazy(async () => ({ default: (await import('./Activity.js')).Activity }));
const SystemStatus = lazy(async () => ({ default: (await import('./SystemStatus.js')).SystemStatus }));

interface Topic {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly icon: JSX.Element;
  readonly scope?: string;
  readonly adminOnly?: boolean;
}

const TOPICS: readonly Topic[] = [
  { id: 'algemeen', path: '/instellingen', label: 'Algemeen', icon: <IconGear /> },
  { id: 'team', path: '/team', label: 'Team', icon: <IconTeam />, adminOnly: true },
  { id: 'abonnement', path: '/facturatie', label: 'Abonnement & verbruik', icon: <IconCard />, adminOnly: true },
  { id: 'beveiliging', path: '/beveiliging', label: 'Beveiliging', icon: <IconShield /> },
  { id: 'activiteit', path: '/activiteit', label: 'Activiteit', icon: <IconList />, scope: 'audit:read' },
  { id: 'systeem', path: '/systeem', label: 'Systeemstatus', icon: <IconHeart /> },
];

/** Wat er onder de titel staat, per onderwerp. */
const TOPIC_DESCRIPTION: Readonly<Record<string, string>> = {
  algemeen: 'De naam en het kenmerk van deze omgeving.',
  team: 'Wie er meekijkt, wie er mag wijzigen, en wie er nog moet accepteren.',
  abonnement: 'Uw pakket, wat u deze periode heeft verbruikt en uw facturen.',
  beveiliging: 'Uw wachtwoord, tweefactorauthenticatie en herstelcodes.',
  activiteit: 'Elke wijziging in dit account, nieuwste eerst.',
  systeem: 'Of het platform, de database en de motor het doen.',
};

export function SettingsHub(props: HubProps): JSX.Element {
  const { can, isAdmin } = useSession();

  const topics = TOPICS.filter(
    (topic) => (topic.adminOnly !== true || isAdmin) && (topic.scope === undefined || can(topic.scope)),
  );
  const active = topics.find((topic) => topic.path === props.path) ?? topics[0];

  return (
    <>
      <PageHeader
        title={props.destination.title}
        description={active === undefined ? props.destination.description : TOPIC_DESCRIPTION[active.id]}
      />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Onderwerpen binnen instellingen">
          {topics.map((topic) => (
            <button
              key={topic.id}
              type="button"
              className="settings-nav-item"
              {...(topic.id === active?.id ? { 'aria-current': 'page' as const } : {})}
              onClick={() => props.navigate(topic.path)}
            >
              {topic.icon}
              {topic.label}
            </button>
          ))}
        </nav>

        <div className="settings-pane">
          <Suspense fallback={<SettingsLoading />}>
            {active?.id === 'algemeen' && <Settings onNavigate={(to) => props.navigate(to)} />}
            {active?.id === 'team' && <Team />}
            {active?.id === 'abonnement' && <Billing />}
            {active?.id === 'beveiliging' && <Security />}
            {active?.id === 'activiteit' && <Activity />}
            {active?.id === 'systeem' && <SystemStatus />}
          </Suspense>
        </div>
      </div>
    </>
  );
}

function SettingsLoading(): JSX.Element {
  return (
    <div className="section">
      <SkeletonBlock lines={4} label="Het onderwerp wordt geladen" />
    </div>
  );
}
