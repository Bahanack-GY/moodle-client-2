import { ApiErrorCode, MAX_CHAT_FILE_BYTES, dmConversationKey, type ChatMessageDto, type CurrentCallDto, type RealtimeTokenDto } from '@mc/types';
import { db, scenario } from '../db.ts';
import { error, HttpResponse, isLocalTier, jsonBody, route, type MockRoute } from '../http.ts';
import { isChatMessage } from '../../realtime/chat-realtime.ts';

/**
 * Realtime chat (ADR-005). The mocks have no LiveKit server, so the token
 * endpoint says "disabled" and the UI falls back to sync/polling — exactly
 * what happens on a server without LiveKit configured.
 */
export const realtimeRoutes: MockRoute[] = [
  route('realtime', 'get', '/chat/realtime-token', () => {
    const body: RealtimeTokenDto = { enabled: false };
    return HttpResponse.json(body);
  }),

  // Desktop: a message received in realtime is handed to the local backend.
  route('realtime', 'post', '/chat/inbound', async ({ request, user }) => {
    if (!isLocalTier(request)) return error(404, ApiErrorCode.NOT_FOUND, 'Cannot POST /api/v1/chat/inbound');
    const body = await jsonBody<ChatMessageDto>(request);
    if (!isChatMessage(body)) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid chat message', ['body']);
    if (body.senderMoodleUserId !== user.moodleUserId && body.recipientMoodleUserId !== user.moodleUserId) {
      return error(403, ApiErrorCode.FORBIDDEN, 'Not a participant');
    }
    const existing = db.messages.find((m) => m.id === body.id);
    if (existing) return HttpResponse.json(existing);
    const msg: ChatMessageDto = { ...body, sync: 'synced' };
    db.messages.push(msg);
    return HttpResponse.json(msg, { status: 201 });
  }),

  // Calls (ADR-010) need LiveKit, which the mocks don't have: like a server without it.
  route('realtime', 'post', '/calls', () => error(503, ApiErrorCode.CALLS_UNAVAILABLE, 'Calls are not available on this server')),
  route('realtime', 'get', '/calls/current', () => HttpResponse.json({ call: null } satisfies CurrentCallDto)),
  ...(['accept', 'decline', 'hangup'] as const).map((action) =>
    route('realtime', 'post', `/calls/:id/${action}`, () => error(404, ApiErrorCode.NOT_FOUND, 'Call not found')),
  ),

  // Files shared in a conversation: stored in memory for the page session.
  route('chat', 'post', '/chat/files', async ({ request, user }) => {
    if (isLocalTier(request) && scenario.syncPhase === 'offline') return error(503, ApiErrorCode.CENTRAL_UNREACHABLE, 'Offline');
    const form = await request.formData().catch(() => null);
    // Duck-typed: under jsdom the request's File is not the page's File class.
    const raw = form?.get('file');
    const file = raw && typeof raw === 'object' && 'name' in raw ? (raw as File) : null;
    const recipient = Number(form?.get('recipientMoodleUserId'));
    if (!file || !Number.isInteger(recipient)) return error(400, ApiErrorCode.VALIDATION_FAILED, 'file and recipientMoodleUserId are required');
    if (file.size > MAX_CHAT_FILE_BYTES) return error(413, ApiErrorCode.VALIDATION_FAILED, 'File too large');
    const id = `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    sharedFiles.set(id, file);
    const msg: ChatMessageDto = {
      id: `m-file-${id}`,
      conversationKey: dmConversationKey(user.moodleUserId, recipient),
      senderMoodleUserId: user.moodleUserId,
      recipientMoodleUserId: recipient,
      body: `Fichier : ${file.name}`,
      sentAt: new Date().toISOString(),
      sync: 'synced',
      kind: 'file',
      file: { id, filename: file.name, mimeType: file.type || null, size: file.size },
    };
    db.messages.push(msg);
    return HttpResponse.json(msg, { status: 201 });
  }),
  route<{ id: string }>('chat', 'get', '/chat/files/:id/content', ({ params }) => {
    const f = sharedFiles.get(params.id);
    if (!f) return error(404, ApiErrorCode.NOT_FOUND, 'File not found');
    return new HttpResponse(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } });
  }),
];

const sharedFiles = new Map<string, File>();
