import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchAudit, type AuditEntry } from '../api.js';
import { Section, Empty, Spinner, formatDateTime } from '../components/ui.js';

/**
 * Het logboek: wie deed wat, en wanneer.
 *
 * Elke schrijfactie in het platform legt hier een regel neer — dat gebeurde al
 * vanaf het begin, maar er was geen enkel scherm dat het toonde. Voor een klant
 * is dit het antwoord op "wie heeft die koppeling verwijderd" en, bij een
 * accountantscontrole, het bewijs dat er niets buiten het systeem om gaat.
 *
 * Filteren gebeurt op de server. Alleen de laatste paar honderd regels in de
 * browser doorzoeken zou bij "vorige maand" een antwoord geven dat er compleet
 * uitziet maar het niet is.
 */

/** Nederlandse naam per handeling; onbekende sleutels blijven leesbaar staan. */
const ACTION_LABEL: Readonly<Record<string, string>> = {
  'api_key.create': 'API-sleutel aangemaakt',
  'api_key.revoke': 'API-sleutel ingetrokken',
  'approval.requested': 'Goedkeuring gevraagd',
  'auth.login': 'Ingelogd',
  'auth.logout': 'Uitgelogd',
  'auth.refresh_reuse_detected': 'Hergebruikte sessietoken geweigerd',
  'billing.checkout_started': 'Pakketkeuze gestart',
  'connector.test_failed': 'Verbindingstest mislukt',
  'connector.test_ok': 'Verbindingstest geslaagd',
  'credential.delete': 'Geheim verwijderd',
  'credential.upsert': 'Geheim opgeslagen',
  'email.verified': 'E-mailadres bevestigd',
  'invitation.accepted': 'Uitnodiging geaccepteerd',
  'invitation.create': 'Uitnodiging verstuurd',
  'invitation.revoke': 'Uitnodiging ingetrokken',
  'oauth.authorize_started': 'Koppeling gestart',
  'oauth.connected': 'Koppeling gemaakt',
  'oauth.disconnected': 'Koppeling verwijderd',
  'oauth.engine_linked': 'Koppeling aan de motor gegeven',
  'oauth.refreshed': 'Koppeling ververst',
  'password.reset_completed': 'Wachtwoord hersteld',
  'password.reset_requested': 'Wachtwoordherstel aangevraagd',
  'template.deploy': 'Template uitgerold',
  'tenant.register': 'Omgeving aangemaakt',
  'tenant.rename': 'Naam van de omgeving gewijzigd',
  'totp.disabled': 'Tweefactorauthenticatie uitgezet',
  'totp.enabled': 'Tweefactorauthenticatie aangezet',
  'totp.recovery_codes_replaced': 'Herstelcodes vervangen',
  'user.create': 'Gebruiker toegevoegd',
  'webhook.rejected': 'Webhook geweigerd',
  'webhook_endpoint.create': 'Webhook-adres aangemaakt',
  'webhook_endpoint.delete': 'Webhook-adres verwijderd',
  'workflow.create': 'Workflow aangemaakt',
  'workflow.graph.update': 'Workflow bewerkt',
  'workflow.link': 'Workflow gekoppeld',
  'workflow.update': 'Workflow gewijzigd',
};

const PERIODS = [
  { value: '', label: 'Alles' },
  { value: '1', label: 'Laatste 24 uur' },
  { value: '7', label: 'Laatste 7 dagen' },
  { value: '30', label: 'Laatste 30 dagen' },
] as const;

function sinceFor(days: string): string | undefined {
  if (days === '') return undefined;
  return new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000).toISOString();
}

function actorOf(entry: AuditEntry): string {
  if (entry.actorEmail !== null) return entry.actorEmail;
  if (entry.actorType === 'api_key') return 'API-sleutel';
  if (entry.actorType === 'system') return 'Stroomlijn (systeem)';
  return entry.actorId ?? '—';
}

export function Activity(): JSX.Element {
  const [action, setAction] = useState('');
  const [actorId, setActorId] = useState('');
  const [period, setPeriod] = useState('');

  const log = useQuery({
    queryKey: ['audit', action, actorId, period],
    queryFn: () =>
      fetchAudit({
        ...(action === '' ? {} : { action }),
        ...(actorId === '' ? {} : { actorId }),
        ...(sinceFor(period) === undefined ? {} : { since: sinceFor(period) as string }),
      }),
  });

  const entries = log.data?.entries ?? [];
  // De actorlijst komt uit wat er getoond wordt; een aparte gebruikersquery zou
  // de admin-rol vereisen, en dit scherm mag ook voor anderen open staan.
  const actors = new Map<string, string>();
  for (const entry of entries) {
    if (entry.actorId !== null && entry.actorEmail !== null) actors.set(entry.actorId, entry.actorEmail);
  }

  return (
    <Section
      title="Activiteit"
      subtitle="Elke wijziging in dit account, nieuwste eerst"
      padded={false}
      actions={
        /*
          Drie filters zonder zichtbaar label: de eerste optie ("Alle
          handelingen", "Iedereen") vertelt een ziende lezer waar het over gaat.
          Een schermlezer krijgt die aanwijzing niet — die hoort alleen drie keer
          "keuzelijst". Vandaar aria-label, en niet een <label>: er is geen plek
          voor drie opschriften in een kopregel, en de zichtbare aanwijzing is
          er al.
        */
        <div className="row wrap">
          <select aria-label="Filter op handeling" value={action} onChange={(event) => setAction(event.target.value)} >
            <option value="">Alle handelingen</option>
            {(log.data?.actions ?? []).map((entry) => (
              <option key={entry} value={entry}>
                {ACTION_LABEL[entry] ?? entry}
              </option>
            ))}
          </select>
          <select aria-label="Filter op wie het deed" value={actorId} onChange={(event) => setActorId(event.target.value)} >
            <option value="">Iedereen</option>
            {[...actors.entries()].map(([id, email]) => (
              <option key={id} value={id}>
                {email}
              </option>
            ))}
          </select>
          <select aria-label="Filter op periode" value={period} onChange={(event) => setPeriod(event.target.value)} >
            {PERIODS.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
      }
   >
      {log.isPending ? (
        <div className="empty">
          <Spinner />
        </div>
      ) : entries.length === 0 ? (
        <Empty title="Geen activiteit gevonden">
          Pas het filter aan, of wacht tot er iets gebeurt in dit account.
        </Empty>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Wanneer</th>
                <th>Wie</th>
                <th>Wat</th>
                <th>Waarop</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="mono">{formatDateTime(entry.createdAt)}</td>
                  <td>{actorOf(entry)}</td>
                  <td>{ACTION_LABEL[entry.action] ?? entry.action}</td>
                  <td className="mono small">{entry.subject ?? '—'}</td>
                  <td className="small muted">{describe(entry.metadata)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/**
 * De metadata leesbaar maken.
 *
 * Bewust plat: er staan geen geheimen in het logboek (dat wordt bij het
 * schrijven al afgevangen), maar een JSON-blok in een tabelcel leest niemand.
 */
function describe(metadata: Record<string, unknown>): string {
  const parts = Object.entries(metadata)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  return parts.length === 0 ? '—' : parts.join(' · ');
}
