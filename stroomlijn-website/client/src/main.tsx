import { hydrateRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

/**
 * De HTML is geprerenderd (§9.1), dus hydrateren in plaats van renderen: de
 * tekst staat er al voordat dit script draait. Faalt het script, dan blijft de
 * pagina leesbaar — alleen zonder beweging.
 */
hydrateRoot(document.getElementById("root")!, <App />);
