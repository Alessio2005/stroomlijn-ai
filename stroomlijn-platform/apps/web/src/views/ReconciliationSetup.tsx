import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type ReconciliationSetupStatus } from '../api.js';
import { useToast } from '../components/toast.js';
import {
  Checklist,
  Empty,
  ErrorState,
  PageHeader,
  Section,
  SkeletonBlock,
  Toggle,
} from '../components/ui.js';
import type { ScreenMeta } from './screen.js';

/**
 * Onboarding van de reconciliatie.
 *
 * Dit scherm bestaat omdat het Fase 4-rapport één ding als grootste
 * onboardinggat aanwees: de administratie, het dagboek en de tegenrekening van
 * Exact waren constructor-argumenten. Elke nieuwe klant was daarmee een deploy.
 *
 * Twee dingen die het scherm bewust wél en niet doet.
 *
 * **Het raadt niets.** De drie Exact-waarden worden bij Exact zelf opgehaald en
 * als lijst getoond. Er is geen standaard en geen vrij tekstveld: een
 * grootboekrekening die niet bestaat levert pas bij het boeken een fout op, en
 * dan staat de oorzaak drie schermen terug.
 *
 * **Het waarschuwt over de testsleutel.** Mollie's Settlements API kent geen
 * testmodus. Wie hier een `test_`-sleutel invult krijgt nooit een uitbetaling
 * binnen en concludeert terecht dat het niet werkt. Die waarschuwing hoort op
 * het moment van invullen te staan, niet in de documentatie.
 */

/* De vorm staat in api.ts: het overzicht toont dezelfde stand, en twee kopieën
   van hetzelfde antwoord lopen uiteen zodra de server een veld toevoegt. */
type SetupStatus = ReconciliationSetupStatus;

interface Division {
  readonly code: number;
  readonly name: string;
  readonly currency: string | null;
}

interface Journal {
  readonly code: string;
  readonly description: string;
}

interface GlAccount {
  readonly code: string;
  readonly description: string;
}

export function ReconciliationSetup(props: { destination: ScreenMeta }): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [division, setDivision] = useState<number | null>(null);
  const [journal, setJournal] = useState<string>('');
  const [glAccount, setGlAccount] = useState<string>('');
  const [glSearch, setGlSearch] = useState<string>('');
  const [mollieKey, setMollieKey] = useState<string>('');

  const status = useQuery({
    queryKey: ['reconciliation-setup'],
    queryFn: () => api<SetupStatus>('/api/reconciliation/setup'),
  });

  const chosenDivision = division ?? status.data?.settings.exactDivision ?? null;

  // De lijsten worden pas opgehaald wanneer er een koppeling is. Zonder die
  // voorwaarde staat er bij een niet-gekoppelde tenant drie keer een foutmelding
  // op het scherm die niets toevoegt aan "u bent nog niet gekoppeld".
  const connected = status.data !== undefined && !status.data.exact.missing.includes('exactConnection');

  const divisions = useQuery({
    queryKey: ['exact-divisions'],
    queryFn: () => api<Division[]>('/api/reconciliation/setup/divisions'),
    enabled: connected,
    retry: false,
  });

  const journals = useQuery({
    queryKey: ['exact-journals', chosenDivision],
    queryFn: () => api<Journal[]>(`/api/reconciliation/setup/journals?division=${chosenDivision ?? ''}`),
    enabled: connected && chosenDivision !== null,
    retry: false,
  });

  const glAccounts = useQuery({
    queryKey: ['exact-gl-accounts', chosenDivision, glSearch],
    queryFn: () =>
      api<GlAccount[]>(
        `/api/reconciliation/setup/gl-accounts?division=${chosenDivision ?? ''}` +
          `${glSearch === '' ? '' : `&search=${encodeURIComponent(glSearch)}`}`,
      ),
    enabled: connected && chosenDivision !== null,
    retry: false,
  });

  const save = useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      api<{ saved: boolean }>('/api/reconciliation/setup', { method: 'PUT', body: input }),
    onSuccess: () => {
      toast.success('Instellingen opgeslagen', 'De volgende synchronisatie gebruikt deze waarden.');
      void queryClient.invalidateQueries({ queryKey: ['reconciliation-setup'] });
    },
    onError: (caught) => toast.fromError(caught, 'Opslaan is niet gelukt.'),
  });

  const saveKey = useMutation({
    mutationFn: (apiKey: string) =>
      api<{ saved: boolean; mode: string; warning: string | null }>('/api/reconciliation/setup/mollie-key', {
        method: 'PUT',
        body: { apiKey },
      }),
    onSuccess: (result) => {
      setMollieKey('');
      if (result.warning !== null) {
        // Geen success-toast: dit ís het probleem, niet een detail erbij.
        toast.error('Testsleutel opgeslagen', result.warning);
      } else {
        toast.success('Mollie-sleutel opgeslagen', 'Uitbetalingen kunnen nu opgehaald worden.');
      }
      void queryClient.invalidateQueries({ queryKey: ['reconciliation-setup'] });
    },
    onError: (caught) => toast.fromError(caught, 'De sleutel is niet opgeslagen.'),
  });

  const test = useMutation({
    mutationFn: () =>
      api<{ mollie: { ok: boolean; detail: string }; exact: { ok: boolean; detail: string } }>(
        '/api/reconciliation/setup/test',
        { method: 'POST', body: {} },
      ),
    onSuccess: (result) => {
      if (result.mollie.ok && result.exact.ok) {
        toast.success('Beide koppelingen werken', 'U kunt de synchronisatie aanzetten.');
      } else {
        toast.error(
          'Nog niet alles werkt',
          `Mollie: ${result.mollie.detail} — Exact: ${result.exact.detail}`,
        );
      }
    },
    onError: (caught) => toast.fromError(caught, 'De test kon niet uitgevoerd worden.'),
  });

  const header = <PageHeader title={props.destination.title} description={props.destination.description} />;

  if (status.isLoading) {
    return (
      <>
        {header}
        <Section padded={false}>
          <SkeletonBlock lines={5} label="De inrichting wordt opgehaald" />
        </Section>
      </>
    );
  }

  if (status.data === undefined) {
    return (
      <>
        {header}
        <Section padded={false}>
          <ErrorState
            title="De inrichting kon niet worden opgehaald"
            onRetry={() => void status.refetch()}
            busy={status.isFetching}
          >
            Het Control Plane antwoordde niet op de vraag hoe uw reconciliatie is ingesteld. Er is niets gewijzigd;
            dit scherm weet alleen even niet wat er al klaarstaat.
          </ErrorState>
        </Section>
      </>
    );
  }

  const settings = status.data.settings;
  const currentJournal = journal !== '' ? journal : (settings.exactBankJournalCode ?? '');
  const currentGl = glAccount !== '' ? glAccount : (settings.exactSuspenseGlAccount ?? '');
  const complete = chosenDivision !== null && currentJournal !== '' && currentGl !== '';

  return (
    <>
      {header}
      <Section title="Wat er nog moet gebeuren" subtitle="Stroomlijn kan pas boeken als deze stappen klaar zijn.">
        <Checklist steps={status.data.nextSteps} />
      </Section>

      <Section title="Mollie" subtitle={status.data.mollie.detail}>
        <div className="stack">
          <label className="field">
            <span>API-sleutel</span>
            <input
              type="password"
              value={mollieKey}
              placeholder="live_..."
              autoComplete="off"
              onChange={(event) => setMollieKey(event.target.value)}
            />
          </label>
          <p className="muted small">
            Gebruik een <strong>live-sleutel</strong>. Mollie levert uitbetalingen niet in testmodus — met een
            testsleutel komt er niets binnen om te reconciliëren.
          </p>
          <div>
            <button
              type="button"
              className="btn primary"
              disabled={mollieKey.trim() === '' || saveKey.isPending}
              onClick={() => saveKey.mutate(mollieKey.trim())}
           >
              Sleutel opslaan
            </button>
          </div>
        </div>
      </Section>

      <Section title="Exact Online" subtitle={status.data.exact.detail}>
        {!connected ? (
          <Empty title="Nog niet gekoppeld">
            Koppel Exact Online eerst via Koppelingen. Daarna kunt u hier de administratie kiezen.
          </Empty>
        ) : (
          <div className="stack">
            <label className="field">
              <span>Administratie</span>
              <select
                value={chosenDivision ?? ''}
                onChange={(event) => {
                  setDivision(event.target.value === '' ? null : Number(event.target.value));
                  // Dagboek en rekening horen bij een administratie. Ze laten
                  // staan zou een keuze uit een andere administratie bewaren.
                  setJournal('');
                  setGlAccount('');
                }}
             >
                <option value="">— kies een administratie —</option>
                {(divisions.data ?? []).map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name} ({item.code})
                  </option>
                ))}
              </select>
              {divisions.isError && (
                <span className="muted small">De administraties konden niet opgehaald worden.</span>
              )}
            </label>

            <label className="field">
              <span>Bankdagboek</span>
              <select
                value={currentJournal}
                disabled={chosenDivision === null}
                onChange={(event) => setJournal(event.target.value)}
             >
                <option value="">— kies een dagboek —</option>
                {(journals.data ?? []).map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} — {item.description}
                  </option>
                ))}
              </select>
              <span className="muted small">
                Hier landt de uitbetaling van Mollie als bankregel. Alleen dagboeken van het type bank.
              </span>
            </label>

            <label className="field">
              <span>Tegenrekening</span>
              <input
                type="search"
                placeholder="Zoek op nummer of omschrijving"
                value={glSearch}
                disabled={chosenDivision === null}
                onChange={(event) => setGlSearch(event.target.value)}
              />
              <select
                value={currentGl}
                disabled={chosenDivision === null}
                onChange={(event) => setGlAccount(event.target.value)}
             >
                <option value="">— kies een grootboekrekening —</option>
                {(glAccounts.data ?? []).map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} — {item.description}
                  </option>
                ))}
              </select>
              <span className="muted small">
                Waar de tegenboeking op komt. Weet u het niet zeker? Vraag het uw accountant — deze keuze is
                boekhoudkundig en Stroomlijn vult hem bewust niet voor u in.
              </span>
            </label>

            <div className="row gap">
              <button
                type="button"
                className="btn primary"
                disabled={!complete || save.isPending}
                onClick={() =>
                  save.mutate({
                    exactDivision: chosenDivision,
                    exactBankJournalCode: currentJournal,
                    exactSuspenseGlAccount: currentGl,
                  })
                }
             >
                Opslaan
              </button>
              <button type="button" className="btn" disabled={test.isPending} onClick={() => test.mutate()}>
                Verbinding testen
              </button>
            </div>
          </div>
        )}
      </Section>

      <Section title="Automatisch synchroniseren" subtitle="Hoe vaak Stroomlijn nieuwe uitbetalingen ophaalt.">
        <div className="stack">
          <Toggle
            label="Synchronisatie aan"
            checked={settings.syncEnabled}
            // Aanzetten zonder complete configuratie levert wel gegevens op maar
            // niets om ermee te doen; de database weigert het ook.
            disabled={!status.data.exact.ready || save.isPending}
            onChange={(next) => save.mutate({ syncEnabled: next })}
          />
          {!status.data.exact.ready && (
            <p className="muted small">
              Eerst de instellingen hierboven afmaken. Zonder administratie, dagboek en tegenrekening valt er niets
              te boeken.
            </p>
          )}
          <p className="muted small">
            Er wordt elke {settings.syncIntervalMinutes} minuten gekeken of er nieuwe uitbetalingen zijn. Voorstellen
            worden altijd eerst aan u voorgelegd — er wordt niets automatisch geboekt.
          </p>
        </div>
      </Section>
    </>
  );
}
