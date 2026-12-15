import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChatMessageDto } from '@mc/types';
import { db, setScenario } from '../../mocks/db.ts';
import { expectNoA11yViolations, renderApp } from '../../test/utils.tsx';

const KEY = 'dm:12:31'; // Aïcha Mbarga (31) ↔ Paul Ngono (12)
const line = (id: string, extra: Partial<ChatMessageDto>): ChatMessageDto => ({
  id,
  conversationKey: KEY,
  senderMoodleUserId: 12,
  recipientMoodleUserId: 31,
  body: 'fallback',
  sentAt: new Date().toISOString(),
  sync: 'synced',
  ...extra,
});

describe('calls in a conversation', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('shows call lines from my side, file messages, and the call buttons', async () => {
    db.messages.push(
      line('call-1', { kind: 'call', call: { callId: 'c1', media: 'video', outcome: 'missed', durationSec: null, callerMoodleUserId: 12 } }),
      line('call-2', { senderMoodleUserId: 31, recipientMoodleUserId: 12, kind: 'call', call: { callId: 'c2', media: 'audio', outcome: 'completed', durationSec: 245, callerMoodleUserId: 31 } }),
      line('file-1', { kind: 'file', file: { id: 'f1', filename: 'Rapport TP1.pdf', mimeType: 'application/pdf', size: 2_400_000 } }),
    );
    renderApp(`/messages/${encodeURIComponent(KEY)}`, { as: 'etu.mbarga' });
    const log = await screen.findByRole('log', { name: /Messages avec Paul Ngono/ });
    expect(await within(log).findByText('Appel vidéo manqué')).toBeInTheDocument();
    expect(within(log).getByText('Appel audio · 4 min')).toBeInTheDocument();
    expect(within(log).getByRole('button', { name: 'Rappeler Paul Ngono' })).toBeInTheDocument();
    expect(within(log).getByText('Rapport TP1.pdf')).toBeInTheDocument();
    expect(within(log).getByRole('button', { name: 'Télécharger Rapport TP1.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Appel audio avec Paul Ngono' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('button', { name: 'Appel vidéo avec Paul Ngono' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Envoyer un fichier à Paul Ngono/ })).toBeInTheDocument();
    await expectNoA11yViolations();
  });

  it('a server without LiveKit: starting a call says so plainly', async () => {
    const user = userEvent.setup();
    renderApp(`/messages/${encodeURIComponent(KEY)}`, { as: 'etu.mbarga' });
    await screen.findByRole('log');
    await user.click(screen.getByRole('button', { name: 'Appel audio avec Paul Ngono' }));
    expect(await screen.findByText(/Les appels ne sont pas disponibles sur ce serveur/)).toBeInTheDocument();
  });

  it('sends a file from the composer: it appears in the thread', async () => {
    // Node's fetch cannot serialise jsdom's FormData/File, so this test uses
    // Node's own classes (the browser has a single implementation).
    const NodeFormData = (await new Response('a=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }).formData()).constructor;
    const { File: NodeFile } = await import('node:buffer');
    vi.stubGlobal('FormData', NodeFormData);
    vi.stubGlobal('File', NodeFile);
    const user = userEvent.setup();
    renderApp(`/messages/${encodeURIComponent(KEY)}`, { as: 'etu.mbarga' });
    const log = await screen.findByRole('log');
    const input = screen.getByTestId('chat-file-input') as HTMLInputElement;
    await user.upload(input, new NodeFile(['bonjour'], 'notes cours.txt', { type: 'text/plain' }) as unknown as File);
    expect(await within(log).findByText('notes cours.txt')).toBeInTheDocument();
    expect(db.messages.some((m) => m.kind === 'file' && m.file?.filename === 'notes cours.txt')).toBe(true);
  });

  it('desktop offline: call and file buttons are disabled with "Indisponible hors ligne"', { timeout: 20000 }, async () => {
    sessionStorage.setItem('mc:dev-client', 'desktop');
    setScenario({ syncPhase: 'offline' });
    renderApp(`/messages/${encodeURIComponent(KEY)}`, { as: 'etu.mbarga' });
    await screen.findAllByRole('button', { name: /État de synchronisation.*Hors ligne/ }, { timeout: 9000 });
    const audio = screen.getByRole('button', { name: 'Appel audio avec Paul Ngono' });
    await waitFor(() => expect(audio).toHaveAttribute('aria-disabled', 'true'));
    expect(audio).toHaveAccessibleDescription('Indisponible hors ligne');
    expect(screen.getByRole('button', { name: 'Appel vidéo avec Paul Ngono' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /Envoyer un fichier à Paul Ngono/ })).toHaveAttribute('aria-disabled', 'true');
  });
});
