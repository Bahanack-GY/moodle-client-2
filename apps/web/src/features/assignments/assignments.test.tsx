import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';
import { htmlToMarkup, markupToHtml } from './shared.tsx';

const HEUR = 'Évaluation heuristique de l’application ENSPY Mobile';

describe('Assignments — student', () => {
  it('lists open assignments sorted by due date with status chips', async () => {
    renderApp('/assignments', { as: 'etu.mbarga' });
    const list = await screen.findByRole('region', { name: 'Liste des devoirs' });
    const links = await within(list).findAllByRole('link');
    expect(links[0]).toHaveTextContent('TP adressage IP'); // overdue first (earliest due date)
    expect(within(list).getByText(HEUR)).toBeInTheDocument();
    expect(within(list).getAllByText('Brouillon enregistré').length).toBeGreaterThan(0);
    await expectNoA11yViolations();
  });

  it('renders sanitised instructions (no script) and the status panel', async () => {
    renderApp('/assignments/a-ihm-heur', { as: 'etu.mbarga' });
    expect(await screen.findByRole('heading', { level: 1, name: HEUR })).toBeInTheDocument();
    expect(await screen.findByText(/Réalisez une/)).toBeInTheDocument();
    expect(document.querySelector('.prose-moodle script')).toBeNull();
    expect(document.body.textContent).not.toContain('alert("xss")');
    expect(screen.getByRole('heading', { name: 'Statut' })).toBeInTheDocument();
    expect(screen.getByText('Grille heuristiques Nielsen.pdf')).toBeInTheDocument();
    // Attached on this device, not yet in Moodle.
    expect(screen.getByText('Evaluation ENSPY Mobile - brouillon.pdf').closest('li')).toHaveTextContent('En attente d’envoi');
    await expectNoA11yViolations();
  });

  it('saves a draft and shows the autosave line', async () => {
    const user = userEvent.setup();
    renderApp('/assignments/a-ihm-heur', { as: 'etu.mbarga' });
    const editor = await screen.findByLabelText('Texte en ligne');
    await user.type(editor, ' Problème 2 : pas de retour visuel.');
    expect(screen.getByText('Modifications non enregistrées')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }));
    expect(await screen.findByText(/Brouillon enregistré à \d{2}:\d{2}/)).toBeInTheDocument();
  });

  it('validates files (type, count) before uploading', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderApp('/assignments/a-ihm-heur', { as: 'etu.mbarga' });
    await screen.findByLabelText('Texte en ligne');
    const input = screen.getByTestId('submission-file-input');
    await user.upload(input, new File(['x'], 'photo.png', { type: 'image/png' }));
    expect(await screen.findByText(/ce type de fichier n’est pas accepté/)).toBeInTheDocument();
    // 1 file already attached, 3 max: the third new one is refused before any upload.
    const pdf = (n: string) => new File(['%PDF'], n, { type: 'application/pdf' });
    await user.upload(input, [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
    expect(await screen.findByText('Vous pouvez joindre au plus 3 fichiers.')).toBeInTheDocument();
  });

  it('web: submit asks for confirmation, then shows "Remis" and becomes read-only', async () => {
    const user = userEvent.setup();
    renderApp('/assignments/a-ihm-heur', { as: 'etu.mbarga' });
    await user.click(await screen.findByRole('button', { name: 'Remettre le devoir' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remettre le devoir ?' });
    expect(within(dialog).getByText('Vous ne pourrez plus le modifier.')).toBeInTheDocument();
    await expectNoA11yViolations(dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Remettre' }));
    await waitFor(() => expect(screen.getAllByText('Remis').length).toBeGreaterThan(0));
    // Clear confirmation, and Moodle has it (web writes go straight through).
    expect(await screen.findByText(/^Devoir remis le \d\d\/\d\d à \d\d:\d\d$/)).toBeInTheDocument();
    expect(screen.getByText('Moodle l’a bien reçu. Vous ne pouvez plus le modifier.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Texte en ligne')).toBeNull();
  });

  it('desktop: submitting queues it locally ("En attente d’envoi") with the offline-sync banner', async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    const user = userEvent.setup();
    renderApp('/assignments/a-ihm-heur', { as: 'etu.mbarga' });
    await user.click(await screen.findByRole('button', { name: 'Remettre le devoir' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remettre' }));
    await waitFor(() => expect(screen.getAllByText('En attente d’envoi').length).toBeGreaterThan(0));
    expect(await screen.findByText(/Votre devoir sera envoyé automatiquement à la prochaine synchronisation/)).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('refuses to submit an empty submission', async () => {
    const user = userEvent.setup();
    renderApp('/assignments/a-gl-classes', { as: 'etu.mbarga' });
    await user.click(await screen.findByRole('button', { name: 'Remettre le devoir' }));
    expect(await screen.findByText('Ajoutez un texte ou un fichier avant de remettre le devoir.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('graded assignment shows the grade in neutral text with feedback', async () => {
    renderApp('/assignments/a-ihm-personas', { as: 'etu.mbarga' });
    expect(await screen.findByText('15,5 / 20')).toBeInTheDocument();
    expect(screen.getByText(/Personas crédibles/)).toBeInTheDocument();
  });
});

describe('Assignments — teacher grading', () => {
  it('lists assignments with counts under "À corriger"', async () => {
    renderApp('/assignments', { as: 'prof.ngono' });
    expect(await screen.findByRole('heading', { level: 1, name: 'À corriger' })).toBeInTheDocument();
    expect((await screen.findAllByText('4 à noter')).length).toBeGreaterThan(0);
    await expectNoA11yViolations();
  });

  it('validates the grade range and saves "15,5"', async () => {
    const user = userEvent.setup();
    renderApp('/assignments/a-ihm-heur', { as: 'prof.ngono' });
    const list = await screen.findByRole('listbox', { name: 'Remises des étudiants' });
    const selected = await within(list).findByRole('option', { selected: true });
    expect(selected).toHaveTextContent('Brice Tchinda');

    const grade = await screen.findByLabelText('Note / 20');
    await user.clear(grade);
    await user.type(grade, '25');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('La note doit être comprise entre 0 et 20.')).toBeInTheDocument();
    expect(grade).toHaveAttribute('aria-invalid', 'true');
    await expectNoA11yViolations();

    await user.clear(grade);
    await user.type(grade, '15,5');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Note enregistrée pour Brice Tchinda.')).toBeInTheDocument();
    await waitFor(() => expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('15,5 / 20'));
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('Noté');
  });

  it('moves through submissions with the arrow keys', async () => {
    const user = userEvent.setup();
    renderApp('/assignments/a-ihm-heur', { as: 'prof.ngono' });
    const list = await screen.findByRole('listbox');
    const first = await within(list).findByRole('option', { selected: true });
    first.focus();
    await user.keyboard('{ArrowDown}');
    // The list opens on "À noter": the next submission to grade is Estelle.
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('Estelle Ngo Bassong');
    expect(document.activeElement).toHaveTextContent('Estelle Ngo Bassong');
  });
});

describe('online-text markup', () => {
  it('round-trips bold, italic, lists and links to HTML', () => {
    const html = markupToHtml('Un **mot** et *autre*.\n\n- a\n- b\n\n[lien](https://example.org)');
    expect(html).toBe('<p>Un <strong>mot</strong> et <em>autre</em>.</p><ul><li>a</li><li>b</li></ul><p><a href="https://example.org">lien</a></p>');
    expect(htmlToMarkup(html)).toBe('Un **mot** et *autre*.\n\n- a\n- b\n\n[lien](https://example.org)');
    expect(markupToHtml('<b>x</b>')).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>');
  });
});
