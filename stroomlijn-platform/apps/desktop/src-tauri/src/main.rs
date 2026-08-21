// Geen consolevenster achter de applicatie op Windows in een releasebuild.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Stroomlijn als bureaubladapplicatie — een venster en een icoon.
//!
//! ============================================================================
//! WAT DIT WEL IS
//! ============================================================================
//!
//! Een schil om het bestaande dashboard. Geen tweede product, geen tweede
//! codebase, geen enkel scherm dat hier bestaat en in de browser niet.
//! [DEC-026](../../../../docs/00_meta/decisions.md) staat deze schil toe en
//! houdt tegelijk overeind wat DEC-023 beschermde: het gevaar was nooit een
//! venster, het was een **tweede implementatie** die op de dag dat iemand er één
//! aanraakt uiteen begint te lopen.
//!
//! Als iets in dit bestand ooit iets over afletteren, bedragen of uitzonderingen
//! moet weten, dan is het ontwerp fout. Dan hoort die kennis in `apps/web`.
//!
//! ============================================================================
//! WAT DIT NIET DOET, EN WAAROM ELK PUNT
//! ============================================================================
//!
//! **Geen bestandssysteem, geen shell, geen willekeurige URL-opener.** De
//! `capabilities/default.json` geeft precies drie dingen toe. Alles wat er niet
//! in staat, kan de schil niet — en dat is de bedoeling van Tauri's
//! rechtenmodel: standaard niets.
//!
//! **Geen navigatie buiten de eigen oorsprong.** `on_navigation` weigert elk
//! adres dat niet de geconfigureerde Control Plane is. Een dashboard dat naar
//! een willekeurige site kan navigeren, is een browser met de rechten van een
//! applicatie — en een phishinglink in een uitzonderingsomschrijving zou daar
//! binnen het vertrouwde venster openen. Externe links gaan naar de systeem-
//! browser, waar de gebruiker de adresbalk ziet.
//!
//! **Geen enkel financieel antwoord op schijf.** Dat is de regel uit DEC-023 die
//! DEC-026 uitdrukkelijk overneemt. De schil cachet niets, schrijft niets en
//! bewaart geen sessie: het geheugen zit in de server, en een goedgekeurd bedrag
//! dat uit een cache kwam is een bedrag dat niemand gezien heeft.
//!
//! **Geen devtools in een releasebuild.** Een inspecteur op een scherm met
//! bedragen van een klant hoort daar niet, en de crate-feature staat er niet in.
//!
//! ============================================================================
//! WAAR HET DASHBOARD VANDAAN KOMT
//! ============================================================================
//!
//! Uit `STROOMLIJN_APP_URL`, gezet tijdens de build. Niet hardgecodeerd, want
//! `app.stroomlijn.ai` heeft nog geen DNS-record (founder-checklist item 6) en
//! een schil die naar een adres wijst dat niet bestaat, is een schil die niet
//! te testen valt. In ontwikkeling is de standaard `http://localhost:3001` —
//! hetzelfde adres dat `npm run dev` opzet.

use tauri::{Url, WebviewUrl, WebviewWindowBuilder};

/// Het adres van de Control Plane, vastgelegd tijdens de build.
///
/// `option_env!` en niet `env!`: ontbreekt de variabele, dan valt hij terug op
/// de ontwikkelwaarde in plaats van de build te laten falen. Een build die
/// omvalt omdat er geen productieadres is, blokkeert het bouwen van precies de
/// versie waarmee je zou willen testen.
const APP_URL: &str = match option_env!("STROOMLIJN_APP_URL") {
    Some(url) => url,
    None => "http://localhost:3001",
};

/// Mag de webview hierheen navigeren?
///
/// Alleen naar de geconfigureerde oorsprong, vergeleken op **schema, host én
/// poort**.
///
/// **Waarom niet op een prefix van de string.** De voor de hand liggende fout is
/// `url.as_str().starts_with(APP_URL)`, met `APP_URL` de constante zoals hij
/// hierboven staat: `"https://app.stroomlijn.ai"`, zonder afsluitende slash.
/// Twee adressen glippen daar doorheen:
///
///   `https://app.stroomlijn.ai.kwaad.nl/`   — een langer domein
///   `https://app.stroomlijn.ai@kwaad.nl/`   — onze naam als gebruikersnaam,
///                                             de echte host is `kwaad.nl`
///
/// Die tweede is de gemene: hij ziet er in een adresbalk uit als ons domein en
/// `Url` geeft er netjes `host = kwaad.nl` bij terug. Beide staan hieronder als
/// test, en beide zijn met een mutatie geverifieerd — de prefixversie erin
/// gezet, de tests zien falen, en teruggedraaid.
///
/// (Een prefixcontrole op de *geparste* string zou de eerste toevallig wél
/// weigeren, omdat `Url` er `https://app.stroomlijn.ai/` van maakt. Op die
/// toevalligheid vertrouwen is geen beveiliging.)
fn zelfde_oorsprong(doel: &Url, toegestaan: &Url) -> bool {
    doel.scheme() == toegestaan.scheme()
        && doel.host_str() == toegestaan.host_str()
        && doel.port_or_known_default() == toegestaan.port_or_known_default()
}

fn main() {
    let toegestaan = Url::parse(APP_URL).unwrap_or_else(|fout| {
        // Een onbruikbaar adres is een configuratiefout in de build, niet iets
        // om de gebruiker mee op te zadelen met een leeg venster.
        panic!("STROOMLIJN_APP_URL ({APP_URL}) is geen geldig adres: {fout}");
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let toegestaan_voor_navigatie = toegestaan.clone();

            WebviewWindowBuilder::new(app, "hoofd", WebviewUrl::External(toegestaan.clone()))
                .title("Stroomlijn")
                // Ruim genoeg voor de goedkeuringswachtrij naast de zijbalk. Het
                // dashboard is responsief tot 640 px; kleiner mag, maar dan is
                // het niet meer het scherm waar iemand een uur in werkt.
                .inner_size(1280.0, 860.0)
                .min_inner_size(880.0, 600.0)
                .on_navigation(move |url| {
                    if zelfde_oorsprong(url, &toegestaan_voor_navigatie) {
                        return true;
                    }
                    // Geen stilzwijgende weigering: wie op een externe link klikt,
                    // hoort hem te zien openen — in de systeembrowser, waar de
                    // adresbalk staat en waar deze applicatie geen rechten heeft.
                    let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
                    false
                })
                .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Stroomlijn kon niet starten");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// De navigatiegrens, in de vormen waarin hij in het echt aangevallen wordt.
    ///
    /// Deze test staat hier en niet in de TypeScript-suite omdat de regel hier
    /// staat. Een schil die naar een willekeurige site kan navigeren is een
    /// browser met applicatierechten, en de goedkoopste manier om daar te komen
    /// is een domein dat begint met het onze.
    #[test]
    fn laat_alleen_de_eigen_oorsprong_toe() {
        let toegestaan = Url::parse("https://app.stroomlijn.ai").unwrap();
        let mag = |s: &str| zelfde_oorsprong(&Url::parse(s).unwrap(), &toegestaan);

        assert!(mag("https://app.stroomlijn.ai/"));
        assert!(mag("https://app.stroomlijn.ai/uitzonderingen?van=vandaag"));

        // Een langer domein dat met het onze begint: de standaardvorm van een
        // phishingdomein, en het geval dat een prefixcontrole op de ruwe
        // constante doorlaat.
        assert!(!mag("https://app.stroomlijn.ai.kwaad.nl/"));
        // Onze naam als gebruikersnaam. De echte host is `kwaad.nl`, en dit is
        // het adres dat in een adresbalk het meest op het onze lijkt.
        assert!(!mag("https://app.stroomlijn.ai@kwaad.nl/"));
        // En met een wachtwoord erbij, want dat is de vorm die je in het wild
        // tegenkomt.
        assert!(!mag("https://app.stroomlijn.ai:geheim@kwaad.nl/"));
        // De hele oorsprong in het fragment. Betekent niets voor de navigatie,
        // maar het is een string die een naïeve `contains` zou goedkeuren.
        assert!(!mag("https://kwaad.nl/#https://app.stroomlijn.ai/"));
        // Een subdomein is een andere host.
        assert!(!mag("https://kwaad.app.stroomlijn.ai/"));
        // Afwaarderen naar http mag niet: dan reist de sessie in klare tekst.
        assert!(!mag("http://app.stroomlijn.ai/"));
        // De marketingsite is een andere oorsprong en hoort in de browser.
        assert!(!mag("https://stroomlijn.ai/prijzen"));
        assert!(!mag("https://voorbeeld.nl/"));
    }

    /// In ontwikkeling telt de poort mee.
    ///
    /// Zonder deze regel zou een ander proces op dezelfde host — 3000 is de
    /// marketingsite — binnen het venster kunnen laden.
    #[test]
    fn onderscheidt_poorten_in_ontwikkeling() {
        let toegestaan = Url::parse("http://localhost:3001").unwrap();
        let mag = |s: &str| zelfde_oorsprong(&Url::parse(s).unwrap(), &toegestaan);

        assert!(mag("http://localhost:3001/uitzonderingen"));
        assert!(!mag("http://localhost:3000/"));
        assert!(!mag("http://127.0.0.1:3001/"));
    }
}
