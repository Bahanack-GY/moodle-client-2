import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ASSIGNMENT_FILE_SIZES } from '@mc/types';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { draftFromEditor, fileSizeOptions, newAssignmentDraft } from './assignment-draft.ts';

describe('assignment draft helpers', () => {
  it('a new assignment opens on the hour and is due a week later at 23:59', () => {
    const d = newAssignmentDraft(new Date(2027, 0, 4, 10, 37));
    expect(new Date(d.allowSubmissionsFromDate!).getHours()).toBe(10);
    expect(new Date(d.allowSubmissionsFromDate!).getMinutes()).toBe(0);
    const due = new Date(d.dueDate!);
    expect([due.getDate(), due.getHours(), due.getMinutes()]).toEqual([11, 23, 59]);
    expect([d.maxGrade, d.onlineText, d.fileSubmissions, d.visible]).toEqual([20, true, false, true]);
  });

  it('keeps a size set in Moodle in the choices, and drops read-only fields', () => {
    expect(fileSizeOptions(0)).toEqual([...ASSIGNMENT_FILE_SIZES]);
    expect(fileSizeOptions(3 * 1024 * 1024)).toContain(3 * 1024 * 1024);
    const d = draftFromEditor({ ...newAssignmentDraft(), moduleId: 'm', assignmentId: 'a', hasSubmissions: true });
    expect(Object.keys(d)).not.toContain('moduleId');
    expect(Object.keys(d)).not.toContain('hasSubmissions');
  });
});

describe('Assignment editor (teacher)', () => {
  it('creates an assignment from a course section; errors are explained first', { timeout: 30000 }, async () => {
    const u = userEvent.setup();
    const { router } = renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    const heading = await screen.findByRole('heading', { level: 3, name: /Semaine 8 — Tests utilisateurs/ });
    const trigger = within(heading).getByRole('button');
    if (trigger.getAttribute('aria-expanded') !== 'true') await u.click(trigger);
    await u.click(within(heading.parentElement as HTMLElement).getByRole('button', { name: 'Ajouter du contenu' }));
    const chooser = await screen.findByRole('dialog', { name: 'Ajouter du contenu' });
    await u.click(within(chooser).getByRole('button', { name: /^Devoir/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Nouveau devoir' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/courses/c-ihm/assignments/new');

    // Nothing filled in, no way to submit: both are explained and the title gets the focus.
    await u.click(screen.getByRole('checkbox', { name: /Texte en ligne/ }));
    await u.click(screen.getByRole('button', { name: 'Publier le devoir' }));
    expect(await screen.findByText('2 points à corriger avant d’enregistrer.')).toBeInTheDocument();
    expect(screen.getByText('Donnez un titre au devoir.')).toBeInTheDocument();
    expect(screen.getByText(/Choisissez au moins un mode de remise/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Titre du devoir/)).toHaveFocus());
    await expectNoA11yViolations();

    await u.type(screen.getByLabelText(/^Titre du devoir/), 'TP 4 — Test utilisateur');
    await u.type(screen.getByLabelText(/^Consignes/), 'Menez un test avec cinq utilisateurs.');
    await u.click(screen.getByRole('checkbox', { name: /Fichiers/ }));
    await u.selectOptions(screen.getByLabelText('Nombre de fichiers maximum'), '3');
    await u.click(screen.getByRole('button', { name: 'Publier le devoir' }));
    expect(await screen.findByText('Devoir publié.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses/c-ihm'));
    expect(await screen.findByText('TP 4 — Test utilisateur')).toBeInTheDocument();
  });

  it('dates must be in order', { timeout: 20000 }, async () => {
    const u = userEvent.setup();
    renderApp('/courses/c-ihm/assignments/new', { as: 'prof.ngono' });
    await u.type(await screen.findByLabelText(/^Titre du devoir/), 'Rendu');
    const cutoff = screen.getByLabelText(/^Date limite/);
    await u.clear(screen.getByLabelText(/^Date de remise/));
    await u.type(screen.getByLabelText(/^Date de remise/), '2030-05-10T12:00');
    await u.type(cutoff, '2030-05-09T12:00');
    await u.click(screen.getByRole('button', { name: 'Publier le devoir' }));
    expect(await screen.findByText('La date limite ne peut pas précéder la date de remise ni l’ouverture.')).toBeInTheDocument();
    await waitFor(() => expect(cutoff).toHaveFocus());
    expect(cutoff).toHaveAttribute('aria-invalid', 'true');
  });

  it('"Créer un devoir" on the assignments page asks for the course, then lists the new one', { timeout: 30000 }, async () => {
    const u = userEvent.setup();
    const { router } = renderApp('/assignments', { as: 'prof.ngono' });
    await u.click(await screen.findByRole('button', { name: 'Créer un devoir' }));
    expect(await screen.findByText('Dans quel cours ?')).toBeInTheDocument();
    await u.click(screen.getByRole('menuitem', { name: 'Génie Logiciel' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses/c-gl/assignments/new'));
    // No section given: the teacher picks one (the first is preselected).
    expect(await screen.findByLabelText('Section du cours')).toBeInTheDocument();
    await u.type(screen.getByLabelText(/^Titre du devoir/), 'Diagramme de séquence');
    await u.click(screen.getByRole('button', { name: 'Publier le devoir' }));
    expect(await screen.findByText('Devoir publié.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/assignments'));
    expect(await screen.findByText('Diagramme de séquence')).toBeInTheDocument();
  });

  it('edits an assignment from its grading view ("Modifier le devoir")', { timeout: 30000 }, async () => {
    const u = userEvent.setup();
    const { router } = renderApp('/assignments/a-gl-classes', { as: 'prof.ngono' });
    await u.click(await screen.findByRole('link', { name: 'Modifier le devoir' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Modifier le devoir' })).toBeInTheDocument();
    const name = await screen.findByDisplayValue('Diagramme de classes — gestion de bibliothèque');
    expect(screen.getByLabelText(/^Consignes/)).toHaveValue(
      'Proposez le diagramme de classes d’un système de gestion de bibliothèque universitaire (prêts, réservations, pénalités).',
    );
    await u.clear(name);
    await u.type(name, 'Diagramme de classes (v2)');
    await u.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
    expect(await screen.findByText('Devoir enregistré.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/assignments/a-gl-classes'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Diagramme de classes (v2)' })).toBeInTheDocument();
  });

  it('students see neither "Créer un devoir" nor "Modifier le devoir"', async () => {
    renderApp('/assignments', { as: 'etu.mbarga' });
    await screen.findByRole('heading', { level: 1, name: 'Devoirs' });
    expect(screen.queryByRole('button', { name: 'Créer un devoir' })).toBeNull();
    renderApp('/assignments/a-gl-classes', { as: 'etu.mbarga' });
    await screen.findAllByText(/Diagramme de classes/);
    expect(screen.queryByRole('link', { name: 'Modifier le devoir' })).toBeNull();
  });
});
