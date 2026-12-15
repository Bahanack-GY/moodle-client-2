/** Real API: saving a submission that was submitted meanwhile → 409 CONFLICT. */
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../test/setup.ts';
import { renderApp } from '../../test/utils.tsx';

describe('Assignment saved after it was submitted elsewhere', () => {
  it('shows the plain "déjà remis" message (409 CONFLICT from the real API)', async () => {
    server.use(
      http.put('*/api/v1/assignments/:id/submission', () =>
        HttpResponse.json(
          { statusCode: 409, code: 'CONFLICT', message: 'Ce devoir a déjà été remis et ne peut plus être modifié.' },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp('/assignments/a-ihm-heur', { as: 'etu.mbarga' });
    await user.click(await screen.findByRole('button', { name: 'Enregistrer le brouillon' }));
    expect(await screen.findByText(/Ce devoir a déjà été remis.*il ne peut plus être modifié\./)).toBeInTheDocument();
  });
});
