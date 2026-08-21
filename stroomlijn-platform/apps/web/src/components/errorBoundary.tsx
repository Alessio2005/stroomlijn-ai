import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * De vangnetgrens van het dashboard.
 *
 * Er was er geen. Eén renderfout — een veld dat `null` blijkt te zijn, een
 * datum die niet parst — gaf een wit scherm zonder tekst, zonder weg terug en
 * zonder spoor. Voor een applicatie waarin iemand geld goedkeurt is dat de
 * slechtste van alle uitkomsten: hij weet niet of zijn actie is aangekomen.
 *
 * Twee soorten fouten, en ze vragen om een ander antwoord.
 *
 * **Een echte fout in het scherm.** Toon wat er misging, laat de rest van het
 * dashboard staan, en bied één weg terug. De technische melding staat erbij —
 * niet omdat de klant hem begrijpt, maar omdat hij hem kan doorgeven.
 *
 * **Een chunk die niet meer bestaat.** Twaalf schermen worden pas geladen
 * wanneer iemand ze opent. Na een nieuwe versie vraagt een openstaande sessie
 * een bestand op dat er niet meer is. Dat is geen storing maar een verouderde
 * pagina, en het hoort ook niet zo te klinken.
 */

interface Props {
  /** Wat er stukging, in mensentaal. Verschijnt in de kop. */
  readonly what: string;
  /** Zonder dit wordt de hele boom vervangen; met dit alleen het binnenste. */
  readonly onReset?: () => void;
  readonly children: ReactNode;
}

interface State {
  readonly error: Error | null;
}

/** Herkent de "dit bestand bestaat niet meer"-fout van een lazy import. */
function isStaleChunk(error: Error): boolean {
  const text = `${error.name} ${error.message}`;
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(text);
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    /*
     * Bewust `console.error` en geen eigen meldkanaal.
     *
     * Er is aan de dashboardkant geen foutrapportage ingericht. Er hier één
     * verzinnen zou betekenen dat er stilletjes gegevens naar buiten gaan
     * vanuit een financiële applicatie — dat is een keuze voor de oprichter,
     * niet voor dit bestand. Wat wél kan: de fout niet laten verdwijnen.
     */
    console.error('[stroomlijn] scherm brak af:', error, info.componentStack);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    if (isStaleChunk(error)) {
      return (
        <div className="alert info" role="alert">
          <strong>Er is een nieuwe versie van Stroomlijn.</strong>
          <p>Uw scherm is nog van de vorige. Herlaad de pagina om verder te gaan; u raakt niets kwijt.</p>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => window.location.reload()}>
              Herladen
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="alert" role="alert">
        <strong>{this.props.what} kon niet getoond worden.</strong>
        <p>
          Er ging iets mis bij het opbouwen van dit scherm. Uw gegevens zijn niet gewijzigd — wat u zag was al
          opgeslagen, en wat u nog niet bevestigd had, is niet uitgevoerd.
        </p>
        <p className="mono small error-detail">
          {error.name}: {error.message}
        </p>
        <div className="row">
          <button type="button" className="btn primary" onClick={this.reset}>
            Opnieuw proberen
          </button>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Pagina herladen
          </button>
        </div>
      </div>
    );
  }
}
