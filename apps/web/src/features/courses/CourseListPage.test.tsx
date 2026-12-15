import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { tokenStore } from '../../api/client.ts';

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

  it('Superadmin: "Créer un cours" links to the admin create dialog', async () => {
    const user = userEvent.setup();
    tokenStore.set('mock.u-admin', false);
    const { router } = renderApp('/courses');
    const create = await screen.findByRole('link', { name: 'Créer un cours' });
    await user.click(create);
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/courses'));
    expect(router.state.location.search).toBe('?create=1');
  });

  it('teacher: creates their own course from the Cours page; students have no such button', async () => {
    const user = userEvent.setup();
    renderApp('/courses', { as: 'prof.ngono' });
    await user.click(await screen.findByRole('button', { name: 'Créer un cours' }));
    const dialog = await screen.findByRole('dialog', { name: 'Créer un cours' });
    expect(within(dialog).getByText(/Vous serez l’enseignant de ce cours/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('searchbox', { name: 'Rechercher un enseignant' })).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Nom du cours' }), 'Ergonomie des interfaces');
    expect(within(dialog).getByRole('textbox', { name: /Nom abrégé/ })).toHaveValue(`EI ${new Date().getFullYear()}`);
    await expectNoA11yViolations(dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Créer le cours' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('student: no "Créer un cours" button', async () => {
    renderApp('/courses', { as: 'etu.mbarga' });
    expect(await screen.findByRole('link', { name: /Interaction Homme-Machine/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Créer un cours' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Créer un cours' })).not.toBeInTheDocument();
  });
});
