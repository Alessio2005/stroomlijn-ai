import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { ToastProvider, useToast } from './components/toast.js';
import { registerServiceWorker } from './serviceWorker.js';
import './tokens.css';
import './base.css';
import './shell.css';
import './components.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Statusgegevens verouderen snel; het dashboard mag ze best vaak ophalen,
      // maar niet bij elke muisbeweging.
      staleTime: 10_000,
      refetchOnWindowFocus: true,
      retry: (failureCount, error) =>
        failureCount < 2 && !(error instanceof Error && error.name === 'ApiError'),
    },
  },
});

/**
 * De aankondiging van een nieuwe versie.
 *
 * Staat hier en niet in `App.tsx`, omdat het niets met de applicatie te maken
 * heeft: het gaat over de schil eromheen en het moet werken in élke toestand,
 * ook wanneer iemand niet is ingelogd. Een aparte component omdat `useToast`
 * een hook is en dus binnen de provider moet hangen.
 */
function VersieMelder(): null {
  const toast = useToast();
  useEffect(() => {
    registerServiceWorker((toepassen) => {
      toast.withAction(
        'Er is een nieuwe versie van Stroomlijn.',
        { label: 'Nu bijwerken', onClick: toepassen },
        'Uw werk blijft staan; het scherm laadt één keer opnieuw.',
      );
    });
  }, [toast]);
  return null;
}

const container = document.getElementById('root');
if (container === null) throw new Error('Element #root ontbreekt in index.html');

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <VersieMelder />
        <App />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
