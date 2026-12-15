import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { buildCsv } from './TeacherGradebook.tsx';

describe('Grades (student)', () => {
  it('shows the course table with neutral grades, missing grades labelled, and switches course', async () => {
    const user = userEvent.setup();
    renderApp('/grades', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Notes' })).toBeInTheDocument();

    const table = await screen.findByRole('table', { name: /Notes du cours Interaction Homme-Machine/ });
    const row = within(table).getByRole('row', { name: /Personas et scénarios/ });
    const grade = within(row).getByText('15,5');
    // Neutral colour: no success/destructive classes on grades (§3.1).
    expect(grade.className).not.toMatch(/success|destructive/);
    expect(within(row).getByRole('button', { name: /Voir le commentaire pour Personas et scénarios/ })).toBeInTheDocument();

    const missing = within(table).getByRole('row', { name: /Examen final/ });
    expect(within(missing).getByRole('img', { name: 'Pas encore noté' })).toBeInTheDocument();
    expect(within(table).getByRole('rowheader', { name: 'Total du cours' })).toBeInTheDocument();
    expect(screen.getByText('Moyenne /20')).toBeInTheDocument();

    await expectNoA11yViolations();

    await user.selectOptions(screen.getByLabelText('Cours'), 'c-gl');
    expect(await screen.findByRole('table', { name: /Notes du cours Génie Logiciel/ })).toBeInTheDocument();
    const gl = screen.getByRole('table', { name: /Génie Logiciel/ });
    expect(within(gl).getByRole('row', { name: /Partiel/ })).toHaveTextContent('11,5');
  });

  it('shows the empty state for a course without grades', async () => {
    const user = userEvent.setup();
    renderApp('/grades', { as: 'etu.mbarga' });
    await screen.findByRole('table');
    await user.selectOptions(screen.getByLabelText('Cours'), 'c-ang');
    expect(await screen.findByText('Aucune note publiée pour ce cours.')).toBeInTheDocument();
  });
});

describe('Grades (teacher)', () => {
  it('renders the read-only grid in a focusable scroll region with links to grading', async () => {
    renderApp('/grades', { as: 'prof.ngono' });
    const region = await screen.findByRole('region', { name: /Carnet de notes du cours Interaction Homme-Machine/ });
    expect(region).toHaveAttribute('tabindex', '0');
    const table = within(region).getByRole('table');
    expect(within(table).getByRole('rowheader', { name: /Aïcha Mbarga/ })).toBeInTheDocument();
    const links = within(table).getAllByRole('link', { name: /Noter Évaluation heuristique/ });
    expect(links[0]).toHaveAttribute('href', '/assignments/a-ihm-heur');
    expect(screen.getByRole('button', { name: /Exporter CSV/ })).toBeEnabled();
    await expectNoA11yViolations();
  });

  it('filters students by name', async () => {
    const user = userEvent.setup();
    renderApp('/grades', { as: 'prof.ngono' });
    const region = await screen.findByRole('region', { name: /Carnet de notes/ });
    await user.type(screen.getByLabelText('Rechercher un étudiant'), 'fotso');
    await waitFor(() => expect(within(region).getAllByRole('rowheader')).toHaveLength(1));
    expect(within(region).getByRole('rowheader', { name: /Junior Fotso/ })).toBeInTheDocument();
  });

  it('builds a semicolon CSV with a BOM and locale decimals', () => {
    const csv = buildCsv(
      {
        courseId: 'c',
        courseTitle: 'IHM',
        items: [{ id: 'i1', name: 'TP; 1', max: 20, assignmentId: null }],
        students: [{ id: 's', name: 'Aïcha Mbarga', group: 'A', grades: { i1: 15.5 }, total: 15.5 }],
      },
      [{ id: 's', name: 'Aïcha Mbarga', group: 'A', grades: { i1: 15.5 }, total: 15.5 }],
      { student: 'Étudiant', group: 'Groupe', total: 'Moyenne' },
    );
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('Étudiant;Groupe;"TP; 1 (/20)";Moyenne');
    expect(csv).toContain('Aïcha Mbarga;A;15,5;15,5');
  });
});
