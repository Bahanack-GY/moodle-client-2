import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Dashboard', () => {
  it('student: greets, shows stats, courses and due-soon list, no a11y violations', async () => {
    renderApp('/', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: /Aïcha/ })).toBeInTheDocument();
    const courses = await screen.findByRole('region', { name: 'Mes cours' });
    expect(await within(courses).findByRole('link', { name: /Génie Logiciel/ })).toBeInTheDocument();
    expect(await screen.findByText('Évaluation heuristique de l’application ENSPY Mobile')).toBeInTheDocument();
    expect(screen.getByText('Moyenne /20')).toBeInTheDocument();
    // The sync pill is always present.
    expect(screen.getAllByRole('button', { name: /État de synchronisation/ }).length).toBeGreaterThan(0);
    await expectNoA11yViolations();
  });

  it('teacher variant shows submissions to grade', async () => {
    renderApp('/', { as: 'prof.ngono' });
    expect(await screen.findByRole('heading', { level: 1, name: /Paul/ })).toBeInTheDocument();
    const todo = await screen.findByRole('region', { name: 'À faire' });
    expect(await within(todo).findByRole('link', { name: /Évaluation heuristique.*copies à corriger.*Corriger/ })).toBeInTheDocument();
    expect(screen.getByText('Copies à corriger')).toBeInTheDocument();
  });
});
