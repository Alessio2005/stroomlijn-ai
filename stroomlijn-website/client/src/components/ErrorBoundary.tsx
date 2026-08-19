import { Component, type ReactNode } from "react";
import { CONTACT_EMAIL } from "@/routes";

/**
 * Nederlandse terugvalpagina in de eigen vormtaal (W-22). De stacktrace gaat
 * niet meer naar het scherm: die vertelt een bezoeker niets en een aanvaller
 * soms wel. In `vite dev` blijft hij zichtbaar, want daar is hij nuttig.
 */
class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="boundary">
        <div className="shell">
          <span className="eyebrow">Er ging iets mis</span>
          <h1>Deze pagina laadde niet.</h1>
          <p>
            Probeer de pagina te herladen. Blijft het misgaan, laat het dan weten via{" "}
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> — vermeld welk
            adres je probeerde te openen.
          </p>
          <button
            type="button"
            className="button button--light"
            onClick={() => window.location.reload()}
          >
            Pagina herladen
          </button>
          {import.meta.env.DEV && (
            <pre className="boundary-trace">{error.stack}</pre>
          )}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
