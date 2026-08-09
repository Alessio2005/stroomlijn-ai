import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

/**
 * Testopstelling voor het dashboard.
 *
 * jsdom kent geen layout: elementen hebben geen breedte en er is geen
 * `ResizeObserver`. React Flow meet zijn canvas bij het opstarten en zou daar
 * op stuklopen. De aanvullingen hieronder zijn precies de browser-API's die het
 * nodig heeft — geen nabootsing van React Flow zelf, want dan zou de test niet
 * meer over de echte editor gaan.
 */

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class DOMMatrixReadOnlyStub {
  readonly m22 = 1;
  constructor(readonly transform?: string) {}
}

Object.defineProperty(globalThis, 'ResizeObserver', { writable: true, value: ResizeObserverStub });
Object.defineProperty(globalThis, 'DOMMatrixReadOnly', { writable: true, value: DOMMatrixReadOnlyStub });

if (globalThis.HTMLElement !== undefined) {
  Object.defineProperties(globalThis.HTMLElement.prototype, {
    offsetHeight: { get: () => 480 },
    offsetWidth: { get: () => 720 },
  });
}
if (globalThis.SVGElement !== undefined) {
  Object.defineProperty(globalThis.SVGElement.prototype, 'getBBox', {
    writable: true,
    value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  });
}

// jsdom implementeert dit niet; React Flow en de expressiekiezer gebruiken het.
if (globalThis.requestAnimationFrame === undefined) {
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    writable: true,
    value: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0) as unknown as number,
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
