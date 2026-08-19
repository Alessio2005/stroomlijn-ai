import { useId, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Mail } from "@/components/Icons";
import { PageFrame } from "@/components/SiteChrome";
import { CONTACT_EMAIL } from "@/routes";

/**
 * Eerlijke overdracht in plaats van een nep-endpoint (§11, W-04).
 *
 * Versie B zette `sent = true` bij het indienen en stuurde niets. Iemand die
 * een bericht typte, geloofde dat het aangekomen was. Er staat geen server
 * achter deze site, dus in plaats van een succesmelding te verzinnen opent
 * deze knop het e-mailprogramma met het bericht al ingevuld. De knop zegt dat
 * ook: "Open je e-mailprogramma".
 *
 * Er bestaat hier geen "verzonden"-toestand, want de site kan niet weten of de
 * mail verstuurd is. Wat er na het klikken verschijnt, is een uitleg van wat er
 * zojuist gebeurde plus het adres om handmatig te mailen als er niets opende.
 */
type Errors = Partial<Record<"naam" | "email" | "bericht", string>>;

export default function Contact() {
  const [errors, setErrors] = useState<Errors>({});
  const [handedOff, setHandedOff] = useState(false);
  const noteRef = useRef<HTMLDivElement>(null);
  const ids = {
    naam: useId(),
    email: useId(),
    bedrijf: useId(),
    bericht: useId(),
    consent: useId(),
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (k: string) => String(data.get(k) ?? "").trim();

    const naam = get("naam");
    const email = get("email");
    const bedrijf = get("bedrijf");
    const bericht = get("bericht");

    const next: Errors = {};
    if (!naam) next.naam = "Vul je naam in, dan weten we wie we terugmailen.";
    if (!email) next.email = "Vul je e-mailadres in.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      next.email = "Dit adres mist een @ of een punt achter de domeinnaam.";
    if (!bericht) next.bericht = "Schrijf kort waar het over gaat.";

    setErrors(next);
    if (Object.keys(next).length > 0) {
      const first = Object.keys(next)[0] as keyof Errors;
      document.getElementById(ids[first])?.focus();
      return;
    }

    const subject = `Gesprek over afletteren — ${bedrijf || naam}`;
    const body = [
      `Naam: ${naam}`,
      `Bedrijf: ${bedrijf || "—"}`,
      `E-mail: ${email}`,
      "",
      "Waar het over gaat:",
      bericht,
    ].join("\n");

    setHandedOff(true);
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
  };

  return (
    <PageFrame>
      <section className="contact-hero">
        <div className="contact-rails" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="shell contact-grid">
          <div>
            <span className="eyebrow">Contact</span>
            <h1>
              Eén gesprek van
              <br />
              een half uur.
            </h1>
            <p>
              Vertel welke verkoopkanalen, betaalproviders en boekhouding je gebruikt,
              en wie het afletteren nu doet. We zoeken op dit moment geen klanten maar
              gesprekken: we willen weten of het probleem dat wij oplossen het
              probleem is dat jij hebt.
            </p>
            <div className="contact-side">
              <Mail />
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </div>
            <p className="contact-fineprint">
              Geen nieuwsbrief, geen verkooptraject, geen automatische opvolging. Als
              het niet past, is dat ook een uitkomst.
            </p>
          </div>

          <form className="contact-form" onSubmit={submit} noValidate>
            <div className="intake-bar">
              <span>Intake · financiële context</span>
              <span>01 / 01</span>
            </div>
            <div className="intake-flow" aria-hidden="true">
              <b>Kanalen</b>
              <i />
              <b>Betalingen</b>
              <i />
              <b>Boekhouding</b>
            </div>

            <div className="field">
              <label htmlFor={ids.naam}>Naam</label>
              <input
                id={ids.naam}
                name="naam"
                autoComplete="name"
                placeholder="Je naam"
                aria-invalid={!!errors.naam}
                aria-describedby={errors.naam ? `${ids.naam}-fout` : undefined}
              />
              {errors.naam && (
                <p className="field-error" id={`${ids.naam}-fout`}>
                  {errors.naam}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor={ids.email}>Werk-e-mail</label>
              <input
                id={ids.email}
                name="email"
                type="email"
                autoComplete="email"
                placeholder="naam@bedrijf.nl"
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? `${ids.email}-fout` : undefined}
              />
              {errors.email && (
                <p className="field-error" id={`${ids.email}-fout`}>
                  {errors.email}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor={ids.bedrijf}>Bedrijf</label>
              <input
                id={ids.bedrijf}
                name="bedrijf"
                autoComplete="organization"
                placeholder="Bedrijfsnaam"
              />
            </div>

            <div className="field">
              <label htmlFor={ids.bericht}>Waar wil je het over hebben?</label>
              <textarea
                id={ids.bericht}
                name="bericht"
                rows={4}
                placeholder="Bijvoorbeeld: Shopify, Mollie en Exact, en mijn boekhouder factureert het afletteren per uur."
                aria-invalid={!!errors.bericht}
                aria-describedby={errors.bericht ? `${ids.bericht}-fout` : undefined}
              />
              {errors.bericht && (
                <p className="field-error" id={`${ids.bericht}-fout`}>
                  {errors.bericht}
                </p>
              )}
            </div>

            <button className="button button--dark" type="submit" aria-describedby={ids.consent}>
              Open je e-mailprogramma <ChevronRight />
            </button>
            <small id={ids.consent}>
              Deze knop verstuurt niets. Hij opent je eigen e-mailprogramma met het
              bericht ingevuld — jij drukt op verzenden. Deze website slaat niets op
              en stuurt niets door.
            </small>

            <div className="form-note" role="status" aria-live="polite" ref={noteRef}>
              {handedOff && (
                <p>
                  Je e-mailprogramma zou nu geopend moeten zijn met het bericht erin.
                  Verstuur die mail om je vraag af te ronden. Gebeurde er niets, mail
                  dan rechtstreeks naar{" "}
                  <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
                </p>
              )}
            </div>
          </form>
        </div>
      </section>
    </PageFrame>
  );
}
