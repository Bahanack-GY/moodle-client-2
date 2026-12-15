import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

describe('Profile', () => {
  it('shows the Moodle account read-only, never a server URL', async () => {
    renderApp('/profile', { as: 'prof.ngono' });
    expect(await screen.findByRole('heading', { level: 2, name: 'Paul Ngono' })).toBeInTheDocument();
    expect(screen.getByText('prof.ngono')).toBeInTheDocument();
    expect(screen.getAllByText('Enseignant').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/localhost|https?:\/\//);
    await expectNoA11yViolations();
  });
});
