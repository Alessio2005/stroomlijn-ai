import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api.js';

/**
 * Meldingen na een handeling.
 *
 * Waarom niet gewoon een `alert`-blok bovenaan elke pagina: de knop die iemand
 * indrukt staat vaak onderin een tabel, en een melding die tweehonderd pixels
 * hoger verschijnt wordt niet gezien. Een toast verschijnt altijd in beeld en
 * verdwijnt vanzelf — behalve bij een fout, want die wil je kunnen lezen en
 * eventueel met het verzoek-id doorgeven aan support.
 */

export type ToastTone = 'ok' | 'error' | 'info';

/** Een knop ín een melding. Zie `withAction` hieronder. */
export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

interface ToastEntry {
  readonly id: number;
  readonly tone: ToastTone;
  readonly message: string;
  readonly detail: string | undefined;
  readonly action: ToastAction | undefined;
}

interface ToastApi {
  readonly success: (message: string, detail?: string) => void;
  readonly error: (message: string, detail?: string) => void;
  readonly info: (message: string, detail?: string) => void;
  /** Vertaalt een gevangen fout naar een leesbare melding met verzoek-id. */
  readonly fromError: (caught: unknown, fallback: string) => void;
  /**
   * Een melding met één knop, die **niet** vanzelf verdwijnt.
   *
   * Gebouwd voor precies één geval en dat hoort erbij te blijven staan: er is
   * een nieuwe versie van de applicatie geïnstalleerd en die wordt pas actief
   * als de gebruiker het zegt (DEC-023). Een melding met een handeling erin die
   * na vier seconden wegvalt, is een handeling die je mist terwijl je een
   * bedrag zit te lezen — en dan lijkt het alsof de knop er nooit was.
   *
   * Sluiten kan wel, met het kruisje. Wie wegklikt, krijgt de nieuwe versie bij
   * zijn volgende koude start.
   */
  readonly withAction: (message: string, action: ToastAction, detail?: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const DISMISS_AFTER_MS: Readonly<Record<ToastTone, number>> = {
  ok: 4000,
  info: 5000,
  error: 9000,
};

export function ToastProvider(props: { children: ReactNode }): JSX.Element {
  const [toasts, setToasts] = useState<readonly ToastEntry[]>([]);
  const nextId = useRef(1);

  const remove = useCallback((id: number) => {
    setToasts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const push = useCallback((tone: ToastTone, message: string, detail?: string, action?: ToastAction) => {
    const id = nextId.current;
    nextId.current += 1;
    // Hoogstens vier tegelijk; daarboven verdwijnt de oudste.
    setToasts((current) => [...current.slice(-3), { id, tone, message, detail, action }]);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message, detail) => push('ok', message, detail),
      error: (message, detail) => push('error', message, detail),
      info: (message, detail) => push('info', message, detail),
      withAction: (message, action, detail) => push('info', message, detail, action),
      fromError: (caught, fallback) => {
        if (caught instanceof ApiError) {
          push('error', caught.message, caught.requestId === undefined ? undefined : `verzoek ${caught.requestId}`);
        } else if (caught instanceof Error) {
          push('error', fallback, caught.message);
        } else {
          push('error', fallback);
        }
      },
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {props.children}
      <div className="toast-stack" role="region" aria-label="Meldingen">
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={() => remove(toast.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard(props: { toast: ToastEntry; onDismiss: () => void }): JSX.Element {
  const { toast, onDismiss } = props;

  const heeftActie = toast.action !== undefined;

  useEffect(() => {
    // Een melding met een knop verdwijnt niet vanzelf: hij vraagt om een keuze.
    if (heeftActie) return undefined;
    const timer = setTimeout(onDismiss, DISMISS_AFTER_MS[toast.tone]);
    return () => clearTimeout(timer);
  }, [toast.tone, onDismiss, heeftActie]);

  return (
    <div className={`toast ${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <span className="toast-mark" aria-hidden="true">
        {toast.tone === 'ok' ? '✓' : toast.tone === 'error' ? '!' : 'i'}
      </span>
      <div className="toast-text">
        <strong>{toast.message}</strong>
        {toast.detail !== undefined && <span>{toast.detail}</span>}
        {toast.action !== undefined && (
          <button type="button" className="btn small toast-action" onClick={toast.action.onClick}>
            {toast.action.label}
          </button>
        )}
      </div>
      <button type="button" className="toast-close" onClick={onDismiss} aria-label="Melding sluiten">
        ×
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (api === null) throw new Error('useToast vereist een <ToastProvider> hoger in de boom');
  return api;
}
