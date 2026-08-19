import { Link } from "wouter";
import { ChevronRight, Plus } from "@/components/Icons";
import { Reveal } from "@/components/Motion";
import { PageHero } from "@/components/PageHero";
import { PageFrame } from "@/components/SiteChrome";

/**
 * Zeg per koppeling wat waar is (§9.2). "Gebouwd en getest" betekent: de code
 * bestaat en draait in de testsuite. Het betekent níet dat er ooit een echte
 * transactie doorheen is gegaan — dat is voor alle koppelingen nog nooit
 * gebeurd, en dat staat onderaan de pagina.
 */
type Status = "gebouwd" | "aanbouw" | "gepland";

const label: Record<Status, string> = {
  gebouwd: "Gebouwd en getest",
  aanbouw: "In aanbouw",
  gepland: "Gepland",
};

const groups: { label: string; items: [string, string, Status][] }[] = [
  {
    label: "Betalingen",
    items: [
      [
        "Mollie",
        "Betalingen, terugbetalingen, transactiekosten en uitbetalingen. De uitbetaling is het anker waar de rest tegenaan gelegd wordt.",
        "gebouwd",
      ],
    ],
  },
  {
    label: "Boekhouding",
    items: [
      [
        "Exact Online",
        "Boekingen en openstaande posten. Exact staat 60 aanroepen per minuut en 5.000 per dag per administratie toe — daarom wordt een jaar historie over meerdere weken ingelezen, niet in een middag.",
        "gebouwd",
      ],
    ],
  },
  {
    label: "Verkoop",
    items: [
      [
        "Shopify",
        "Orders, regels, btw en retouren. Dit is de koppeling die nog ontbreekt, en de reden dat er nog geen volledige keten gedraaid heeft.",
        "aanbouw",
      ],
      [
        "Amazon",
        "Marktplaatsorders en uitbetalingen. Besloten als richting, nog geen regel code.",
        "gepland",
      ],
      [
        "bol.com",
        "Verkopen, commissies en afrekeningen. Besloten als richting, nog geen regel code.",
        "gepland",
      ],
    ],
  },
];

export default function Integraties() {
  return (
    <PageFrame>
      <PageHero
        eyebrow="Integraties"
        title={
          <>
            Wat er koppelt,
            <br />
            en wat nog niet.
          </>
        }
        intro="Drie systemen zijn genoeg om het probleem op te lossen. Hieronder staat per koppeling wat er is gebouwd en wat er nog niet is — zonder de gebruikelijke wand met logo's."
        image="hero-integraties"
      />

      <section className="section section--paper">
        <div className="shell">
          <Reveal className="section-heading section-heading--narrow">
            <span className="eyebrow">Status per koppeling</span>
            <h2>Gebouwd is niet hetzelfde als gedraaid.</h2>
          </Reveal>
          <div className="integration-groups">
            {groups.map(group => (
              <div className="integration-group" key={group.label}>
                <span>{group.label}</span>
                <div>
                  {group.items.map(([name, copy, status]) => (
                    <article key={name} className={`status-${status}`}>
                      <header>
                        <b>{name}</b>
                        <span className={`chip chip--${status}`}>{label[status]}</span>
                      </header>
                      <p>{copy}</p>
                    </article>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="future-line">
            <Plus /> Er bestaan ook koppelingen met Moneybird, e-Boekhouden, SnelStart,
            de KVK en VIES. Die zijn gebouwd voor het onderliggende platform en horen
            niet bij dit product; we noemen ze omdat ze bestaan, niet omdat we ze
            aanbieden.
          </p>
        </div>
      </section>

      <section className="section section--paper">
        <div className="shell honest-note">
          <span className="eyebrow">Eerlijk over de status</span>
          <h2>Nog geen enkele echte transactie.</h2>
          <p className="section-lead">
            Alle koppelingen hierboven draaien in een testomgeving tegen realistische
            gegevens, inclusief de vervelende gevallen: gedeeltelijke terugbetalingen,
            uitbetalingen over twee perioden, chargebacks en dubbele webhooks. Wat
            geen enkele koppeling heeft gedaan, is één echte order van één echte
            webshop verwerken. Dat is de eerstvolgende stap, en daar zoeken we
            iemand voor.
          </p>
          <Link className="button button--dark" href="/contact">
            Praat met ons <ChevronRight />
          </Link>
        </div>
      </section>
    </PageFrame>
  );
}
