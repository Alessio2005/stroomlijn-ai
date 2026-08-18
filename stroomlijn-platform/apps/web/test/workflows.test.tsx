import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Workflows } from '../src/views/Workflows.js';
import { renderWithProviders, stubFetch } from './harness.js';

/**
 * De workflowlijst.
 *
 * Hier staan twee soorten workflows door elkaar: die de klant zelf tekent op de
 * eigen motor, en die Stroomlijn in de afgeschermde motor heeft ingericht. Voor
 * die tweede bestaat er geen graaf, dus ook geen "Bewerken" — en dat onderscheid
 * komt van de server (`editable`), het wordt hier niet geraden.
 */

const EIGEN = {
  id: 'wf-1',
  name: 'Factuurcontrole',
  description: 'Controleert inkomende facturen',
  active: true,
  archived: false,
  engine: 'stroomlijn',
  editable: true,
  minutesSavedPerRun: 12,
  hourlyRateEur: 65,
  updatedAt: '2026-08-01T10:00:00.000Z',
};

// Een workflow zonder bewerkbare graaf: bestaat sinds Fase 6 alleen nog als
// gearchiveerde overblijver uit de tijd dat er een tweede motor was.
const AFGESCHERMD = { ...EIGEN, id: 'wf-2', name: 'Oude koppeling', editable: false };

describe('workflows', () => {
  it('opent de editor met een lege graaf via "Nieuwe workflow"', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    stubFetch({ 'GET /api/workflows': [EIGEN] });

    renderWithProviders(<Workflows onOpenEditor={open} />);

    await user.click(await screen.findByRole('button', { name: 'Nieuwe workflow' }));
    // null betekent: nog geen workflow, begin met een lege tekening.
    expect(open).toHaveBeenCalledWith(null);
  });

  it('biedt "Bewerken" alleen aan bij een workflow die een graaf heeft', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    stubFetch({ 'GET /api/workflows': [EIGEN, AFGESCHERMD] });

    renderWithProviders(<Workflows onOpenEditor={open} />);

    const rows = await screen.findAllByRole('row');
    const eigen = rows.find((row) => row.textContent?.includes('Factuurcontrole')) as HTMLElement;
    const afgeschermd = rows.find((row) => row.textContent?.includes('Oude koppeling')) as HTMLElement;

    expect(eigen.textContent).toContain('Bewerken');
    expect(afgeschermd.textContent).not.toContain('Bewerken');

    await user.click(within(eigen).getByRole('button', { name: 'Bewerken' }));
    expect(open).toHaveBeenCalledWith('wf-1');
  });
});
