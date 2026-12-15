import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { setScenario } from '../../mocks/db.ts';

const user = () => userEvent.setup();

describe('Quiz list', () => {
  it('web: no offline badge (offline is a desktop feature)', async () => {
    renderApp('/quizzes', { as: 'etu.mbarga' });
    const list = await screen.findByRole('list', { name: 'Liste des quiz' });
    expect(within(list).getByRole('link', { name: /Quiz — Les dix heuristiques/ })).not.toHaveTextContent('Hors ligne possible');
  });

  it('desktop: lists quizzes with status and offline capability', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    renderApp('/quizzes', { as: 'etu.mbarga' });
    const list = await screen.findByRole('list', { name: 'Liste des quiz' });
    const rows = within(list).getAllByRole('link');
    expect(rows.length).toBe(4);
    const heur = within(list).getByRole('link', { name: /Quiz — Les dix heuristiques/ });
    expect(heur).toHaveTextContent('Non commencé');
    expect(heur).toHaveTextContent('Hors ligne possible');
    expect(within(list).getByRole('link', { name: /Diagrammes UML/ })).toHaveTextContent('En ligne uniquement');
    expect(within(list).getByRole('link', { name: /Personas et scénarios/ })).toHaveTextContent('Modifié ailleurs');
    expect(within(list).getByRole('link', { name: /Adressage IPv4/ })).toHaveTextContent('Terminé — note 8 / 10');
    await expectNoA11yViolations();
  });
});

describe('Quiz player', () => {
  it('prepare → answer → save → reopen restores the answer; finish (web) shows the grade', async () => {
    const u = user();
    const { router } = renderApp('/quizzes/q-ihm-heur', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Quiz — Les dix heuristiques' })).toBeInTheDocument();
    // One primary action on every client.
    await u.click(screen.getByRole('button', { name: 'Commencer' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Question 1 sur 3' })).toBeInTheDocument();
    // Sanitised: no script ran, onclick gone.
    expect(document.title).not.toContain('piraté');
    expect(document.querySelector('.quiz-question [onclick]')).toBeNull();
    expect(document.querySelector('.quiz-question script')).toBeNull();

    await u.click(screen.getByLabelText('Vrai'));
    expect(screen.getByText('Modifications non enregistrées')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText(/Réponses enregistrées à \d\d:\d\d/)).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Navigation entre les questions' });
    expect(within(nav).getByRole('button', { name: /Question 1, Répondu/ })).toHaveAttribute('aria-current', 'step');
    await expectNoA11yViolations();

    // Question 2: multichoice — clicking the answer text selects the radio.
    await u.click(screen.getByRole('button', { name: 'Question suivante' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Question 2 sur 3' })).toBeInTheDocument();
    await u.click(screen.getByText('Contrôle et liberté de l’utilisateur'));
    expect(screen.getByRole('radio', { name: /Contrôle et liberté/ })).toBeChecked();

    // Leave and come back: answers are restored from the server copy.
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText(/Réponses enregistrées à/);
    await router.navigate('/quizzes');
    await screen.findByRole('list', { name: 'Liste des quiz' });
    await router.navigate('/quizzes/q-ihm-heur');
    expect(await screen.findByRole('heading', { level: 2, name: 'Question 1 sur 3' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Vrai' })).toBeChecked();

    await u.click(screen.getByRole('button', { name: 'Terminer et envoyer' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Terminer et envoyer le quiz\u202f?' });
    expect(dialog).toHaveTextContent('1 question n’a pas de réponse.');
    await u.click(within(dialog).getByRole('button', { name: 'Terminer et envoyer' }));
    expect(await screen.findByText(/Note\s*: 6,67 \/ 10/)).toBeInTheDocument();
  });

  it('desktop: finishing queues the attempt until the next sync', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    const u = user();
    renderApp('/quizzes/q-ihm-heur', { as: 'etu.mbarga' });
    await u.click(await screen.findByRole('button', { name: 'Commencer' }));
    await screen.findByRole('heading', { level: 2, name: 'Question 1 sur 3' });
    await u.click(screen.getByLabelText('Faux'));
    await u.click(screen.getByRole('button', { name: 'Terminer et envoyer' }));
    const dialog = await screen.findByRole('alertdialog');
    await u.click(within(dialog).getByRole('button', { name: 'Terminer et envoyer' }));
    expect(await screen.findByText('Sera envoyé à la prochaine synchronisation.')).toBeInTheDocument();
    expect(screen.getByText('En attente de la note de Moodle.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Question 1 sur 3/ })).toBeNull();
  });

  it('desktop offline: preparing says plainly that the network is needed once', { timeout: 20000 }, async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    setScenario({ syncPhase: 'offline' });
    renderApp('/quizzes/q-ihm-heur', { as: 'etu.mbarga' });
    // The pill switches to "Hors ligne" after the 2 s anti-flicker delay.
    await screen.findAllByRole('button', { name: /État de synchronisation.*Hors ligne/ }, { timeout: 9000 });
    const btn = await screen.findByRole('button', { name: 'Commencer' });
    await waitFor(() => expect(btn).toHaveAttribute('aria-disabled', 'true'));
    expect(btn).toHaveAccessibleDescription('Préparer ce quiz nécessite une connexion Internet, une seule fois.');
  });

  it('online-only quiz explains it; conflict shows the reset banner and lets the user re-answer', async () => {
    const u = user();
    const { router } = renderApp('/quizzes/q-gl-uml', { as: 'etu.mbarga' });
    expect(await screen.findByText(/Ce quiz ne peut se faire qu’en ligne/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Commencer' })).toBeInTheDocument();

    await router.navigate('/quizzes/q-ihm-personas');
    expect(await screen.findByText(/Ce quiz a été modifié ailleurs/)).toBeInTheDocument();
    await u.click(await screen.findByLabelText('Faux'));
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.queryByText(/Ce quiz a été modifié ailleurs/)).toBeNull());
    await expectNoA11yViolations();
  });

  it('one question per screen: progress, review before sending, jump back, friendly result', async () => {
    const u = user();
    renderApp('/quizzes/q-ihm-heur', { as: 'etu.mbarga' });
    await u.click(await screen.findByRole('button', { name: 'Commencer' }));
    await screen.findByRole('heading', { level: 2, name: 'Question 1 sur 3' });
    expect(screen.getByRole('progressbar', { name: 'Progression du quiz' })).toHaveAttribute('aria-valuenow', '0');
    await u.click(screen.getByLabelText('Vrai'));
    expect(screen.getByRole('progressbar', { name: 'Progression du quiz' })).toHaveAttribute('aria-valuenow', '33');
    await u.click(screen.getByRole('button', { name: 'Question suivante' }));
    await u.click(screen.getByRole('button', { name: 'Question suivante' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Question 3 sur 3' })).toBeInTheDocument();
    // Last question: no next, the one step left is to review and send.
    expect(screen.queryByRole('button', { name: 'Question suivante' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Revoir et envoyer' }));
    let dialog = await screen.findByRole('alertdialog', { name: 'Terminer et envoyer le quiz\u202f?' });
    expect(dialog).toHaveTextContent('2 questions n’ont pas de réponse.');
    await u.click(within(dialog).getByRole('button', { name: /^Question 2,\s*À faire$/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Question 2 sur 3' })).toBeInTheDocument();
    await u.click(screen.getByText('Contrôle et liberté de l’utilisateur'));
    await u.click(screen.getByRole('button', { name: 'Question suivante' }));
    await u.click(screen.getByLabelText('Faux'));
    await u.click(screen.getByRole('button', { name: 'Revoir et envoyer' }));
    dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Toutes les questions ont une réponse.');
    await expectNoA11yViolations();
    await u.click(within(dialog).getByRole('button', { name: 'Terminer et envoyer' }));
    expect(await screen.findByText(/Note\s*: 10 \/ 10/)).toBeInTheDocument();
    expect(screen.getByText(/Excellent travail\s!/)).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Note obtenue' })).toHaveAttribute('aria-valuenow', '10');
    expect(screen.getByRole('link', { name: 'Retour au cours' })).toHaveAttribute('href', '/courses/c-ihm');
  });

  it('course detail has a Quiz tab', async () => {
    const u = user();
    renderApp('/courses/c-ihm', { as: 'etu.mbarga' });
    await u.click(await screen.findByRole('tab', { name: 'Quiz' }));
    const list = await screen.findByRole('list', { name: 'Liste des quiz' });
    expect(within(list).getAllByRole('link')).toHaveLength(2);
  });
});

describe('Quiz page — teacher', () => {
  it('no player: edit action and student results instead', async () => {
    const u = user();
    renderApp('/quizzes/q-ihm-heur', { as: 'prof.ngono' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Quiz — Les dix heuristiques' })).toBeInTheDocument();
    const results = await screen.findByRole('region', { name: 'Résultats des étudiants' });
    expect(screen.queryByRole('button', { name: 'Commencer' })).toBeNull();
    expect(await screen.findByRole('link', { name: 'Modifier le quiz' })).toHaveAttribute('href', expect.stringMatching(/^\/courses\/c-ihm\/quizzes\/.+\/edit$/));
    expect(screen.getByRole('link', { name: 'Ouvrir le carnet de notes' })).toHaveAttribute('href', '/grades?course=c-ihm');

    const list = await within(results).findByRole('list', { name: 'Notes des étudiants' });
    const all = within(list).getAllByRole('listitem').length;
    expect(all).toBeGreaterThan(1);
    // "Pas encore fait" filter keeps only students without a grade.
    await u.click(within(results).getByRole('radio', { name: /^Pas encore fait/ }));
    for (const li of within(list).getAllByRole('listitem')) expect(li).toHaveTextContent('Pas encore fait');
    await expectNoA11yViolations();
  });

  it('quiz list shows no "Non commencé" status to a teacher', async () => {
    renderApp('/quizzes', { as: 'prof.ngono' });
    const list = await screen.findByRole('list', { name: 'Liste des quiz' });
    expect(within(list).getAllByRole('link').length).toBeGreaterThan(0);
    expect(list).not.toHaveTextContent('Non commencé');
  });
});
