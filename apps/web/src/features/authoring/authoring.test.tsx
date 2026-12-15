import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { setScenario } from '../../mocks/db.ts';

const user = () => userEvent.setup();

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openAddContent(u: ReturnType<typeof user>, sectionName: RegExp) {
  const heading = await screen.findByRole('heading', { level: 3, name: sectionName });
  const trigger = within(heading).getByRole('button');
  if (trigger.getAttribute('aria-expanded') !== 'true') await u.click(trigger);
  const section = heading.parentElement as HTMLElement;
  await u.click(within(section).getByRole('button', { name: 'Ajouter du contenu' }));
  return screen.findByRole('dialog', { name: 'Ajouter du contenu' });
}

describe('Course authoring (teacher)', () => {
  it('students never see the authoring controls', async () => {
    renderApp('/courses/c-ihm', { as: 'etu.mbarga' });
    await screen.findByRole('heading', { level: 1, name: 'Interaction Homme-Machine' });
    expect(screen.queryByRole('button', { name: 'Ajouter du contenu' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ajouter une section' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions pour/ })).toBeNull();
  });

  it('adds a text page, a link and an announcement from one chooser per section', { timeout: 30000 }, async () => {
    const u = user();
    renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    // Teachers also see empty sections, to fill them.
    expect(await screen.findByRole('heading', { level: 3, name: /Semaine 8 — Tests utilisateurs/ })).toBeInTheDocument();

    let dialog = await openAddContent(u, /Semaine 8 — Tests utilisateurs/);
    expect(dialog).toHaveAccessibleDescription('Dans la section « Semaine 8 — Tests utilisateurs »');
    const choices = within(dialog).getByRole('list', { name: 'Que voulez-vous ajouter ?' });
    expect(within(choices).getAllByRole('button')).toHaveLength(6);
    await expectNoA11yViolations();
    await u.click(within(choices).getByRole('button', { name: /Page de texte/ }));
    dialog = screen.getByRole('dialog', { name: 'Page de texte' });
    // Required fields are checked before anything is sent.
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(within(dialog).getAllByText('Ce champ est obligatoire.')).toHaveLength(2);
    await u.type(within(dialog).getByLabelText(/^Titre/), 'Consignes du TP 4');
    await u.type(within(dialog).getByLabelText(/^Texte/), 'Lisez le sujet.');
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Consignes du TP 4')).toBeInTheDocument();
    expect(await screen.findByText('Ajouté au cours.')).toBeInTheDocument();

    dialog = await openAddContent(u, /Semaine 8 — Tests utilisateurs/);
    await u.click(within(dialog).getByRole('button', { name: /^Lien/ }));
    dialog = screen.getByRole('dialog', { name: 'Lien' });
    await u.type(within(dialog).getByLabelText(/^Titre/), 'Norme WCAG');
    await u.type(within(dialog).getByLabelText(/^Adresse du lien/), 'javascript:alert(1)');
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(within(dialog).getByText(/commence par http/)).toBeInTheDocument();
    await u.clear(within(dialog).getByLabelText(/^Adresse du lien/));
    await u.type(within(dialog).getByLabelText(/^Adresse du lien/), 'https://www.w3.org/WAI/');
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByRole('link', { name: /Norme WCAG/ })).toHaveAttribute('href', 'https://www.w3.org/WAI/');

    dialog = await openAddContent(u, /Semaine 8 — Tests utilisateurs/);
    await u.click(within(dialog).getByRole('button', { name: /Texte ou annonce/ }));
    dialog = screen.getByRole('dialog', { name: 'Texte ou annonce' });
    await u.type(within(dialog).getByLabelText(/^Texte/), 'Pas de cours lundi prochain.');
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    // A label shows its text right in the section.
    await waitFor(() => expect(screen.getByText('Pas de cours lundi prochain.')).toBeInTheDocument(), { timeout: 4000 });
  });

  it('uploads files, then hides, renames and deletes an item', { timeout: 30000 }, async () => {
    // Node's fetch cannot serialise jsdom's FormData/File: use Node's own classes here.
    const NodeFormData = (await new Response('a=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }).formData()).constructor;
    const { File: NodeFile } = await import('node:buffer');
    vi.stubGlobal('FormData', NodeFormData);
    vi.stubGlobal('File', NodeFile);
    const u = user();
    renderApp('/courses/c-gl', { as: 'prof.ngono' });
    let dialog = await openAddContent(u, /Chapitre 2/);
    await u.click(within(dialog).getByRole('button', { name: /^Fichiers/ }));
    dialog = screen.getByRole('dialog', { name: 'Fichiers' });
    await u.upload(within(dialog).getByTestId('authoring-file-input'), [
      new NodeFile(['a'], 'TD 3 - énoncé.pdf', { type: 'application/pdf' }) as unknown as File,
      new NodeFile(['b'], 'TD 3 - données.csv', { type: 'text/csv' }) as unknown as File,
    ]);
    expect(within(within(dialog).getByRole('list', { name: 'Fichiers' })).getAllByRole('listitem')).toHaveLength(2);
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('2 fichiers ajoutés au cours.')).toBeInTheDocument();
    expect(screen.getByText('TD 3 - énoncé')).toBeInTheDocument();

    await u.click(screen.getByRole('button', { name: 'Actions pour « TD 3 - énoncé »' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Masquer pour les étudiants' }));
    expect(await screen.findByText('Masqué pour les étudiants.')).toBeInTheDocument();
    expect(await screen.findAllByText('Masqué pour les étudiants', { selector: '.sr-only' })).toHaveLength(1);

    await u.click(screen.getByRole('button', { name: 'Actions pour « TD 3 - énoncé »' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Renommer' }));
    dialog = await screen.findByRole('dialog', { name: /^Renommer/ });
    await u.clear(within(dialog).getByLabelText('Nouveau nom'));
    await u.type(within(dialog).getByLabelText('Nouveau nom'), 'TD 3 — sujet');
    await u.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('TD 3 — sujet')).toBeInTheDocument();

    await u.click(screen.getByRole('button', { name: 'Actions pour « TD 3 — sujet »' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Supprimer' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Supprimer « TD 3 — sujet » ?' });
    await u.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(screen.queryByText('TD 3 — sujet')).toBeNull());
  });

  it('adds a section', async () => {
    const u = user();
    renderApp('/courses/c-gl', { as: 'prof.ngono' });
    await u.click(await screen.findByRole('button', { name: 'Ajouter une section' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ajouter une section' });
    await u.type(within(dialog).getByLabelText('Nom de la section'), 'Chapitre 3 — Tests');
    await u.click(within(dialog).getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByRole('heading', { level: 3, name: /Chapitre 3 — Tests/ })).toBeInTheDocument();
  });

  it('desktop offline: the controls stay visible but say they need a connection', { timeout: 20000 }, async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    setScenario({ syncPhase: 'offline' });
    renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    await screen.findAllByRole('button', { name: /État de synchronisation.*Hors ligne/ }, { timeout: 9000 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ajouter une section' })).toHaveAttribute('aria-disabled', 'true'));
    for (const b of screen.getAllByRole('button', { name: 'Ajouter du contenu' })) expect(b).toHaveAttribute('aria-disabled', 'true');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ajouter une section' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Quiz editor', () => {
  it('creates a quiz: two questions, reorder, preview, publish; it shows in the course', { timeout: 30000 }, async () => {
    const u = user();
    const { router } = renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    const dialog = await openAddContent(u, /Semaine 8 — Tests utilisateurs/);
    await u.click(within(dialog).getByRole('button', { name: /^Quiz/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Nouveau quiz' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses/c-ihm/quizzes/new'));

    // Publishing an empty draft lists what to fix.
    await u.click(screen.getByRole('button', { name: 'Publier le quiz' }));
    expect(await screen.findByText(/points? à corriger avant de publier/)).toBeInTheDocument();
    expect(screen.getByText('Donnez un titre au quiz.')).toBeInTheDocument();
    expect(screen.getByText('Écrivez l’énoncé.')).toBeInTheDocument();

    await u.type(screen.getByLabelText(/^Titre du quiz/), 'Quiz — Tests utilisateurs');
    // Question 1: multiple choice, the second choice is the right one.
    await u.type(screen.getByLabelText('Énoncé'), 'Combien d’utilisateurs suffisent pour un test rapide ?');
    await u.type(screen.getByLabelText('Proposition 1'), 'Un seul');
    await u.type(screen.getByLabelText('Proposition 2'), 'Cinq');
    await u.type(screen.getByLabelText('Proposition 3'), 'Cent');
    await u.click(screen.getByRole('radio', { name: 'La proposition 2 est une bonne réponse' }));
    expect(screen.getByRole('radio', { name: 'La proposition 1 est une bonne réponse' })).not.toBeChecked();

    // Question 2: true / false.
    await u.click(screen.getByRole('button', { name: 'Ajouter une question' }));
    await u.click(await screen.findByRole('menuitem', { name: /Vrai ou faux/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Question 2' })).toBeInTheDocument();
    await u.type(screen.getByLabelText('Énoncé'), 'Un test utilisateur évalue l’utilisateur.');
    await u.click(screen.getByRole('radio', { name: 'Faux' }));

    // Reorder: question 2 goes first.
    await u.click(screen.getByRole('button', { name: 'Monter la question 2' }));
    const items = within(screen.getByRole('region', { name: 'Questions' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Un test utilisateur évalue');
    await expectNoA11yViolations();

    await u.click(screen.getByRole('button', { name: 'Aperçu' }));
    const preview = await screen.findByRole('dialog', { name: 'Aperçu de « Quiz — Tests utilisateurs »' });
    expect(within(preview).getByText('Question 1 sur 2')).toBeInTheDocument();
    expect(within(preview).getAllByText('Bonne réponse')).toHaveLength(2);
    await u.keyboard('{Escape}');

    await u.click(screen.getByRole('button', { name: 'Publier le quiz' }));
    expect(await screen.findByText('Quiz publié.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses/c-ihm'));
    await waitFor(() => expect(screen.getByText('Quiz — Tests utilisateurs')).toBeInTheDocument(), { timeout: 4000 });
  });

  it('edits an existing quiz from the item menu', { timeout: 30000 }, async () => {
    const u = user();
    const { router } = renderApp('/courses/c-ihm', { as: 'prof.ngono' });
    await u.click(await screen.findByRole('button', { name: 'Actions pour « Quiz — Les dix heuristiques »' }));
    await u.click(await screen.findByRole('menuitem', { name: 'Modifier le quiz' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Modifier le quiz' })).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Quiz — Les dix heuristiques')).toBeInTheDocument();
    const items = within(screen.getByRole('region', { name: 'Questions' })).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    await u.click(within(items[2]!).getByRole('button', { name: /Question 3/ }));
    await u.click(screen.getByRole('button', { name: 'Supprimer la question' }));
    await u.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Supprimer la question' }));
    expect(within(screen.getByRole('region', { name: 'Questions' })).getAllByRole('listitem')).toHaveLength(2);
    await u.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }));
    expect(await screen.findByText('Quiz enregistré.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses/c-ihm'));
  });
});
