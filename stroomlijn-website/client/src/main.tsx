import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

/**
 * De HTML is geprerenderd (§9.1), dus hydrateren in plaats van renderen: de
 * tekst staat er al voordat dit script draait. Faalt het script, dan blijft de
 * pagina leesbaar — alleen zonder beweging.
 *
 * Behalve bij `npm run dev`. De prerender draait in het build-script, ná Vite;
 * de dev-server serveert daarom het kale sjabloon, met `<!--prerender:app-->`
 * en verder niets in `#root`. `hydrateRoot` vindt dan geen enkele overeenkomst
 * en gooit bij élke pagina "Hydration failed" in de console. De pagina komt er
 * wel — React valt terug op renderen — maar de melding staat er, bij elke
 * route, en wijst naar het eerste element dat hij tegenkomt in plaats van naar
 * een oorzaak. Wie dan iets aan de site verandert, ziet een fout die er al
 * stond en zoekt hem in zijn eigen wijziging.
 *
 * De keuze hangt daarom af van wat er staat, niet van een omgevingsvariabele:
 * is `#root` leeg, dan is er niets om te hydrateren.
 */
const root = document.getElementById("root")!;

if (root.firstElementChild === null) {
  createRoot(root).render(<App />);
} else {
  hydrateRoot(root, <App />);
}
