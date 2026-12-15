import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Course detail', () => {
  it('renders sections, modules and tabs; Moodle HTML is sanitised; no a11y violations', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/courses/c-ihm', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Interaction Homme-Machine' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Fil d’Ariane' })).toHaveTextContent('INF 341');

    // The seeded summary contains <img src="x" onerror="alert(1)">: it must be neutralised.
    expect(await screen.findByText('utiles, utilisables et accessibles')).toBeInTheDocument();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    container.querySelectorAll('.prose-moodle img').forEach((img) => expect(img.getAttribute('src')).not.toBe('x'));

    // Small course: every section with content is open; empty sections are hidden.
    expect(screen.getByRole('button', { name: 'Tout réduire' })).toBeInTheDocument();
    expect(screen.queryByText('Semaine 8 — Tests utilisateurs')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Tout réduire' }));
    expect(screen.getByRole('button', { name: 'Tout développer' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tout développer' }));

    // Assignment module links to the assignment.
    expect(screen.getByRole('link', { name: /Évaluation heuristique de l’application ENSPY Mobile/ })).toHaveAttribute(
      'href',
      '/assignments/a-ihm-heur',
    );
    await expectNoA11yViolations();

    // Grades tab (read-only, neutral).
    await user.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(await screen.findByRole('rowheader', { name: 'Personas et scénarios' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Total du cours' })).toBeInTheDocument();
  });

  it('desktop: downloads a file to the device', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    const user = userEvent.setup();
    renderApp('/courses/c-gl', { as: 'etu.mbarga' });
    const btn = await screen.findByRole('button', { name: /^Télécharger (.* \()?GL Cours 2 - UML\.pdf/ });
    await user.click(btn);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Sur l’appareil — ouvrir (.* \()?GL Cours 2 - UML\.pdf/ })).toBeInTheDocument());
    // Already-downloaded files offer removal from the device.
    expect(screen.getByRole('button', { name: /^Options pour (.* \()?GL Cours 2 - UML\.pdf/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Télécharger tout le cours/ })).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('shows an error panel for an unknown course', async () => {
    renderApp('/courses/nope', { as: 'etu.mbarga' });
    expect(await screen.findByText('Impossible d’afficher ce contenu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
});

describe('Course participants tab', () => {
  it('student: teachers first, filter, search, write to someone; no e-mail addresses', async () => {
    const u = userEvent.setup();
    renderApp('/courses/c-ihm', { as: 'etu.mbarga' });
    await u.click(await screen.findByRole('tab', { name: 'Participants' }));
    const list = await screen.findByRole('list', { name: 'Participants du cours' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Paul Ngono');
    expect(rows[0]).toHaveTextContent('Enseignant');
    // Me: marked, and no "write to myself".
    const me = rows.find((r) => r.textContent?.includes('Aïcha Mbarga'))!;
    expect(me).toHaveTextContent('Vous');
    expect(within(me).queryByRole('link')).toBeNull();
    expect(list).not.toHaveTextContent('@');
    expect(within(rows[0]!).getByRole('link', { name: 'Écrire à Paul Ngono' })).toHaveAttribute('href', expect.stringContaining('/messages/dm%3A12%3A31'));

    await u.click(screen.getByRole('radio', { name: /^Enseignants/ }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await u.click(screen.getByRole('radio', { name: /^Tous/ }));
    await u.type(screen.getByRole('searchbox', { name: 'Rechercher un participant' }), 'fotso');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await expectNoA11yViolations();
  });

  it('teacher sees e-mail addresses', async () => {
    const u = userEvent.setup();
    renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    await u.click(await screen.findByRole('tab', { name: 'Participants' }));
    const list = await screen.findByRole('list', { name: 'Participants du cours' });
    expect(list).toHaveTextContent('aicha.mbarga@etu.example.cm');
  });
});
