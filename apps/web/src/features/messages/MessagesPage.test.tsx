import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Messages', () => {
  it('lists conversations and opens a thread', async () => {
    const user = userEvent.setup();
    renderApp('/messages', { as: 'etu.mbarga' });
    const list = await screen.findByRole('region', { name: 'Conversations' });
    expect(await within(list).findByRole('link', { name: /Paul Ngono/ })).toBeInTheDocument();
    await user.click(within(list).getByRole('link', { name: /Junior Fotso/ }));
    const log = await screen.findByRole('log', { name: 'Messages avec Junior Fotso' });
    expect(await within(log).findByText(/On se retrouve à la bibliothèque/)).toBeInTheDocument();
    // Day separators.
    expect(within(log).getByText('Aujourd’hui')).toBeInTheDocument();
    expect(within(log).getByText('Hier')).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('sends with Enter: the new bubble shows "En attente" (text, not just an icon)', async () => {
    const user = userEvent.setup();
    renderApp('/messages/dm%3A31%3A32', { as: 'etu.mbarga' });
    const log = await screen.findByRole('log');
    await within(log).findByText(/On se retrouve à la bibliothèque/);
    const composer = screen.getByRole('textbox', { name: /Écrire un message à Junior Fotso/ });
    await user.type(composer, 'Je serai là à 16 h{Enter}');
    const bubble = await within(log).findByText('Je serai là à 16 h');
    const row = bubble.closest('div.mb-2') as HTMLElement;
    await waitFor(() => expect(within(row).getByText('En attente')).toBeInTheDocument());
    expect(composer).toHaveValue('');
  });

  it('Shift+Enter adds a new line and does not send', async () => {
    const user = userEvent.setup();
    renderApp('/messages/dm%3A31%3A32', { as: 'etu.mbarga' });
    const log = await screen.findByRole('log');
    await within(log).findByText(/On se retrouve à la bibliothèque/);
    const composer = screen.getByRole('textbox', { name: /Écrire un message/ });
    await user.type(composer, 'Ligne 1{Shift>}{Enter}{/Shift}Ligne 2');
    expect(composer).toHaveValue('Ligne 1\nLigne 2');
    expect(within(log).queryByText(/Ligne 1/)).not.toBeInTheDocument();
  });
});
