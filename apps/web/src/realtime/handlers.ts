/**
 * What to do with a chat message received in realtime.
 *  - web: the browser has no local store → put it straight into the React
 *    Query cache of its thread and refresh the conversation list.
 *  - desktop: the local backend owns the data → POST /chat/inbound so it is
 *    stored (and survives restarts), then refetch from it.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { ChatMessageDto } from '@mc/types';
import { endpoints } from '../api/endpoints.ts';
import { qk } from '../api/queries.ts';

/** Insert (or replace) a message in its thread cache, kept in sentAt order. */
export function upsertMessage(qc: QueryClient, msg: ChatMessageDto) {
  qc.setQueryData<ChatMessageDto[]>(qk.messages(msg.conversationKey), (old) => {
    if (!old) return old; // thread never opened: nothing cached, it will fetch when opened
    const i = old.findIndex((m) => m.id === msg.id);
    const next = i >= 0 ? old.map((m, j) => (j === i ? { ...m, ...msg } : m)) : [...old, msg];
    return next.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  });
}

export async function handleWebMessage(qc: QueryClient, msg: ChatMessageDto) {
  upsertMessage(qc, msg);
  await qc.invalidateQueries({ queryKey: qk.conversations });
}

export async function handleDesktopMessage(qc: QueryClient, msg: ChatMessageDto) {
  try {
    await endpoints.inboundMessage(msg);
  } catch {
    // Local backend refused/unavailable: sync will deliver it anyway; still show it.
    upsertMessage(qc, msg);
  }
  await Promise.all([
    qc.invalidateQueries({ queryKey: qk.messages(msg.conversationKey) }),
    qc.invalidateQueries({ queryKey: qk.conversations }),
  ]);
}
