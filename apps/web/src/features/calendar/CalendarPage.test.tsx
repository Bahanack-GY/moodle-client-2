import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { addDays, dayKey, monthWeeks, startOfWeek } from './dates.ts';

// Desktop layout (month view by default).
beforeEach(() => {
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes('min-width'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
});

describe('date helpers', () => {
  it('weeks start on Monday and cover the month', () => {
    const weeks = monthWeeks(new Date(2026, 11, 14));
    expect(weeks[0]![0]!.getDay()).toBe(1);
    expect(dayKey(weeks[0]![0]!)).toBe('2026-11-30');
    expect(weeks.flat().some((d) => dayKey(d) === '2026-12-31')).toBe(true);
    expect(dayKey(startOfWeek(new Date(2026, 11, 20)))).toBe('2026-12-14');
  });
});

describe('Calendar', () => {
  it('month grid: roving focus, arrow keys move by day and week', async () => {
    const user = userEvent.setup();
    renderApp('/calendar', { as: 'etu.mbarga' });
    const grid = await screen.findByRole('grid');
    const today = new Date();
    const focusable = within(grid).getAllByRole('gridcell').filter((c) => c.getAttribute('tabindex') === '0');
    expect(focusable).toHaveLength(1);
    expect(focusable[0]).toHaveAttribute('aria-current', 'date');

    focusable[0]!.focus();
    await user.keyboard('{ArrowRight}');
    const tomorrow = addDays(today, 1);
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(new RegExp(`^\\S+ ${tomorrow.getDate()} `)));
    await user.keyboard('{ArrowDown}');
    const nextWeek = addDays(tomorrow, 7);
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(new RegExp(`^\\S+ ${nextWeek.getDate()} `)));
    expect(document.activeElement).toHaveAttribute('tabindex', '0');

    await expectNoA11yViolations();
  });

  it('Enter on a day opens its events; an event opens its detail', async () => {
    const user = userEvent.setup();
    renderApp('/calendar', { as: 'etu.mbarga' });
    const grid = await screen.findByRole('grid');
    const todayCell = within(grid).getAllByRole('gridcell').find((c) => c.getAttribute('aria-current') === 'date')!;
    todayCell.focus();
    await user.keyboard('{Enter}');
    const sheet = await screen.findByRole('dialog', { name: /Événements du/ });
    await user.click(within(sheet).getByRole('button', { name: /Cours magistral IHM/ }));
    const detail = await screen.findByRole('dialog', { name: 'Détails de l’événement' });
    expect(within(detail).getByText('Salle S-204, bâtiment B.')).toBeInTheDocument();
  });

  it('a day’s sheet creates an event on that day', async () => {
    const user = userEvent.setup();
    renderApp('/calendar', { as: 'etu.mbarga' });
    const grid = await screen.findByRole('grid');
    const todayCell = within(grid).getAllByRole('gridcell').find((c) => c.getAttribute('aria-current') === 'date')!;
    todayCell.focus();
    await user.keyboard('{ArrowRight}{Enter}');
    const sheet = await screen.findByRole('dialog', { name: /Événements du/ });
    await user.click(within(sheet).getByRole('button', { name: 'Ajouter un événement ce jour-là' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvel événement' });
    const tomorrow = addDays(new Date(), 1);
    const iso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    expect(within(dialog).getByLabelText('Date')).toHaveValue(iso);
  });

  it('creates a personal event through the dialog and lists it', async () => {
    const user = userEvent.setup();
    renderApp('/calendar', { as: 'etu.mbarga' });
    await screen.findByRole('grid');
    await user.click(screen.getByRole('button', { name: 'Nouvel événement' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouvel événement' });

    // Validation first.
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Saisissez un titre.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Titre')).toHaveFocus();

    await user.type(within(dialog).getByLabelText('Titre'), 'Révision IHM en binôme');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nouvel événement' })).not.toBeInTheDocument());

    // Switch to the agenda and find it.
    await user.click(screen.getByRole('radio', { name: 'Liste' }));
    expect(await screen.findByRole('button', { name: /Révision IHM en binôme/ })).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('list view shows a pending personal event with its "En attente d’envoi" chip', async () => {
    const user = userEvent.setup();
    renderApp('/calendar', { as: 'etu.mbarga' });
    await screen.findByRole('grid');
    await user.click(screen.getByRole('radio', { name: 'Semaine' }));
    expect(screen.getByRole('button', { name: 'Semaine suivante' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Liste' }));
    // The seeded pending event is 6 days ahead — it may fall in next month.
    const inThisMonth = addDays(new Date(), 6).getMonth() === new Date().getMonth();
    if (inThisMonth) {
      const row = await screen.findByRole('button', { name: /Révisions à la bibliothèque/ });
      expect(within(row).getByText('En attente d’envoi')).toBeInTheDocument();
    }
  });
});
