import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Starting a new conversation', () => {
  it('"Nouveau message" → pick a teacher → empty thread with the composer ready → send', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/messages', { as: 'etu.mbarga' });
    await user.click(await screen.findByRole('button', { name: 'Nouveau message' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nouveau message' });
    const search = within(dialog).getByRole('combobox', { name: 'Rechercher une personne' });
    // Teachers first, with a badge and course chips.
    const options = await within(dialog).findAllByRole('option');
    expect(options[0]).toHaveTextContent(/Enseignant/);
    expect(within(dialog).getByRole('option', { name: /Paul Ngono.*Enseignant.*INF 341/ })).toBeInTheDocument();
    await expectNoA11yViolations(dialog);
    await user.type(search, 'nkoulou');
    await user.click(within(dialog).getByRole('option', { name: /Hélène Nkoulou/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/messages/dm%3A13%3A31'));
    expect(await screen.findByText(/Nouvelle conversation avec Hélène Nkoulou/)).toBeInTheDocument();
    const composer = screen.getByRole('textbox', { name: /Écrire un message à Hélène Nkoulou/ });
    await waitFor(() => expect(composer).toHaveFocus());
    await user.type(composer, 'Bonjour Madame, une question sur le TP2.{Enter}');
    expect(await screen.findByText('Bonjour Madame, une question sur le TP2.')).toBeInTheDocument();
  });

  it('teacher can write to a student from the grading view', async () => {
    renderApp('/assignments/a-ihm-heur', { as: 'prof.ngono' });
    const link = await screen.findByRole('link', { name: /Écrire à Brice Tchinda/ });
    expect(link.getAttribute('href')).toMatch(/^\/messages\/dm%3A12%3A40\?name=Brice/);
  });

  it('student sees "Écrire à Paul Ngono" on the course page', async () => {
    renderApp('/courses/c-ihm', { as: 'etu.mbarga' });
    expect(await screen.findByRole('link', { name: 'Écrire à Paul Ngono' })).toHaveAttribute('href', '/messages/dm%3A12%3A31?name=Paul%20Ngono');
  });
});
