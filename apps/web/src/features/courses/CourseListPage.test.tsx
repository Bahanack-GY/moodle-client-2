import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Course list', () => {
  it('lists the courses, filters by text, shows the no-result state, no a11y violations', async () => {
    const user = userEvent.setup();
    renderApp('/courses', { as: 'etu.mbarga' });
    expect(await screen.findByRole('link', { name: /Interaction Homme-Machine/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Génie Logiciel/ })).toBeInTheDocument();
    await expectNoA11yViolations();

    const filter = screen.getByRole('searchbox', { name: 'Filtrer les cours' });
    await user.type(filter, 'génie');
    expect(screen.queryByRole('link', { name: /Interaction Homme-Machine/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Génie Logiciel/ })).toBeInTheDocument();

    await user.clear(filter);
    await user.type(filter, 'chimie');
    expect(screen.getByText('Aucun cours ne correspond à « chimie ».')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Effacer le filtre' }));
    expect(screen.getByRole('link', { name: /Interaction Homme-Machine/ })).toBeInTheDocument();
  });

  it('honours ?q= from the global search and the status filter', async () => {
    const user = userEvent.setup();
    renderApp('/courses?q=INF%20344', { as: 'etu.mbarga' });
    expect(await screen.findByRole('link', { name: /Réseaux informatiques/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Génie Logiciel/ })).not.toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Filtrer les cours' }));
    await user.click(screen.getByRole('radio', { name: 'Terminés' }));
    expect(screen.getByRole('link', { name: /Mathématiques discrètes/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Génie Logiciel/ })).not.toBeInTheDocument();
  });

  it('desktop: shows device availability and a list view with row actions', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    const user = userEvent.setup();
    renderApp('/courses', { as: 'etu.mbarga' });
    expect((await screen.findAllByText('Disponible hors ligne')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Télécharger le cours Bases de données avancées pour l’utiliser hors ligne' })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Liste' }));
    const row = screen.getByRole('link', { name: 'Génie Logiciel' }).closest('li')!;
    await user.click(within(row).getByRole('button', { name: 'Actions pour Génie Logiciel' }));
    expect(await screen.findByRole('menuitem', { name: 'Télécharger' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Retirer de l’appareil' })).toBeInTheDocument();
    await expectNoA11yViolations();
  });
});
