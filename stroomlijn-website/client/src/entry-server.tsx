import { renderToString } from "react-dom/server";
import App from "./App";

/** Wordt door scripts/prerender.mjs aangeroepen, één keer per route. */
export function render(path: string) {
  return renderToString(<App ssrPath={path} />);
}
