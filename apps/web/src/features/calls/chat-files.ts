/**
 * Files shared in a conversation (ADR-010): from the thread's paperclip or
 * from a call. They always land in the conversation, so nothing is lost when
 * the call ends.
 */
import type { QueryClient } from '@tanstack/react-query';
import { MAX_CHAT_FILE_BYTES, type ChatMessageDto } from '@mc/types';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';

export class FileTooLargeError extends Error {
  constructor() {
    super('File too large');
    this.name = 'FileTooLargeError';
  }
}

/** Upload, then show it in the thread at once (realtime/refetch confirm it). */
export async function shareFile(qc: QueryClient, recipientMoodleUserId: number, file: File): Promise<ChatMessageDto> {
  if (file.size > MAX_CHAT_FILE_BYTES) throw new FileTooLargeError();
  const msg = await endpoints.sendChatFile(recipientMoodleUserId, file);
  qc.setQueryData<ChatMessageDto[]>(qk.messages(msg.conversationKey), (old) =>
    old ? (old.some((m) => m.id === msg.id) ? old : [...old, msg].sort((a, b) => a.sentAt.localeCompare(b.sentAt))) : old,
  );
  void qc.invalidateQueries({ queryKey: qk.conversations });
  return msg;
}

/** Save a shared file through the browser. */
export async function saveSharedFile(fileId: string, filename: string): Promise<void> {
  const blob = await endpoints.chatFileBlob(fileId);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
