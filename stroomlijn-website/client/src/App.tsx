/**
 * Black Current: donkere grafietvlakken, Current Silver-detail en bewuste
 * redactionele witruimte op elke route.
 */
import { Route, Router, Switch } from "wouter";
import ErrorBoundary from "@/components/ErrorBoundary";
import AppOpBeginscherm from "@/pages/App";
import Beveiliging from "@/pages/Beveiliging";
import Contact from "@/pages/Contact";
import HoeHetWerkt from "@/pages/HoeHetWerkt";
import Home from "@/pages/Home";
import Integraties from "@/pages/Integraties";
import { Privacy, Subverwerkers, Voorwaarden } from "@/pages/Legal";
import NotFound from "@/pages/NotFound";
import OverOns from "@/pages/OverOns";
import Prijzen from "@/pages/Prijzen";
import Uitzonderingen from "@/pages/Uitzonderingen";

/**
 * `ssrPath` laat wouter tijdens het prerenderen weten welke route hij moet
 * tekenen. In de browser is hij leeg en leest wouter gewoon de adresbalk.
 */
export default function App({ ssrPath }: { ssrPath?: string }) {
  return (
    <ErrorBoundary>
      <Router ssrPath={ssrPath}>
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/hoe-het-werkt" component={HoeHetWerkt} />
          <Route path="/uitzonderingen" component={Uitzonderingen} />
          <Route path="/integraties" component={Integraties} />
          <Route path="/prijzen" component={Prijzen} />
          <Route path="/beveiliging" component={Beveiliging} />
          <Route path="/app" component={AppOpBeginscherm} />
          <Route path="/over-ons" component={OverOns} />
          <Route path="/contact" component={Contact} />
          <Route path="/privacy" component={Privacy} />
          <Route path="/voorwaarden" component={Voorwaarden} />
          <Route path="/subverwerkers" component={Subverwerkers} />
          <Route component={NotFound} />
        </Switch>
      </Router>
    </ErrorBoundary>
  );
}
