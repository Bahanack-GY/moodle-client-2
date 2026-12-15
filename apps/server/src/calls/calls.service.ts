import { HttpException, Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ApiErrorCode,
  CALL_REALTIME_TOPIC,
  chatMessageExtras,
  dmConversationKey,
  type AuthUser,
  type CallDto,
  type CallEventDto,
  type CallJoinDto,
  type ChatMessageDto,
  type StartCallRequest,
} from '@mc/types';
import { apiError } from '../common/api-error.ts';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';
import { displayNames } from '../domain/display-names.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { RealtimeService } from '../realtime/realtime.service.ts';
import { CallError, CallRegistry, callLogBody, callLogInfo, toCallDto, type CallRecord } from './call-registry.ts';

const callRoom = (id: string) => `call:${id}`;
/** Watchdog: a call whose room stays empty (or half-empty) this long has ended. */
const WATCH_EVERY_MS = 15_000;
const WATCH_GRACE_MS = 20_000;

/**
 * 1:1 audio/video calls over LiveKit (ADR-010). The server is the signalling
 * authority: it rings, times out, and writes the call log line in the
 * conversation. Media goes peer → LiveKit SFU → peer; nothing is recorded.
 */
@Injectable()
export class CallsService implements OnModuleDestroy {
  private readonly log = new Logger(CallsService.name);
  private readonly registry: CallRegistry;
  private readonly watchdog: ReturnType<typeof setInterval>;
  private readonly strikes = new Map<string, number>();

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {
    this.registry = new CallRegistry({
      ringTimeoutMs: config.callRingTimeoutMs,
      onEvent: (type, call) => {
        const event: CallEventDto = { type, call: toCallDto(call) };
        void this.realtime.sendToInboxes([call.caller.moodleUserId, call.callee.moodleUserId], CALL_REALTIME_TOPIC, event);
      },
      onEnded: (call) => {
        this.strikes.delete(call.id);
        void this.writeLog(call).catch((err: unknown) => this.log.error(`call log for ${call.id} failed: ${(err as Error).message}`));
        void this.realtime.closeRoom(callRoom(call.id)); // disconnects whoever is still in it
      },
    });
    this.watchdog = setInterval(() => void this.watch(), WATCH_EVERY_MS);
    this.watchdog.unref?.();
  }

  onModuleDestroy() {
    clearInterval(this.watchdog);
  }

  async start(user: AuthUser, req: StartCallRequest): Promise<CallJoinDto> {
    this.ensureEnabled();
    if (req.calleeMoodleUserId === user.moodleUserId) throw apiError(400, ApiErrorCode.VALIDATION_FAILED, 'You cannot call yourself');
    await this.ensureReachable(user, req.calleeMoodleUserId);
    const names = await displayNames(this.prisma, user.id, [req.calleeMoodleUserId]);
    const call = this.wrap(() =>
      this.registry.start({
        id: randomUUID(),
        media: req.media,
        conversationKey: dmConversationKey(user.moodleUserId, req.calleeMoodleUserId),
        callerUserId: user.id,
        caller: { moodleUserId: user.moodleUserId, name: user.name },
        callee: { moodleUserId: req.calleeMoodleUserId, name: names.get(req.calleeMoodleUserId) ?? `Utilisateur ${req.calleeMoodleUserId}` },
      }),
    );
    return this.join(user, call);
  }

  current(user: AuthUser): CallDto | null {
    const c = this.registry.current(user.moodleUserId);
    return c ? toCallDto(c) : null;
  }

  async accept(user: AuthUser, id: string): Promise<CallJoinDto> {
    this.ensureEnabled();
    const call = this.wrap(() => this.registry.accept(id, user.moodleUserId));
    return this.join(user, call);
  }

  decline(user: AuthUser, id: string): CallDto {
    return toCallDto(this.wrap(() => this.registry.decline(id, user.moodleUserId)));
  }

  hangup(user: AuthUser, id: string): CallDto {
    return toCallDto(this.wrap(() => this.registry.hangup(id, user.moodleUserId)));
  }

  /**
   * Who may call / send a file to whom: the same people as chat — someone from
   * one of the user's courses, or someone they already have a conversation with.
   */
  async ensureReachable(user: AuthUser, otherMoodleUserId: number): Promise<void> {
    const [participant, message] = await Promise.all([
      this.prisma.courseParticipant.findFirst({ where: { userId: user.id, moodleUserId: otherMoodleUserId }, select: { id: true } }),
      this.prisma.chatMessage.findFirst({ where: { conversationKey: dmConversationKey(user.moodleUserId, otherMoodleUserId) }, select: { id: true } }),
    ]);
    if (!participant && !message) throw apiError(403, ApiErrorCode.FORBIDDEN, 'You can only reach people from your courses or conversations');
  }

  private ensureEnabled() {
    if (!this.realtime.enabled) throw apiError(503, ApiErrorCode.CALLS_UNAVAILABLE, 'Calls are not available on this server');
  }

  private async join(user: AuthUser, call: CallRecord): Promise<CallJoinDto> {
    const room = callRoom(call.id);
    const { url, token } = await this.realtime.callToken(user, room);
    return { call: toCallDto(call), url, token, room };
  }

  private wrap<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (!(err instanceof CallError)) throw err;
      const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'FORBIDDEN' ? 403 : 409;
      const code = err.code === 'NOT_FOUND' ? ApiErrorCode.NOT_FOUND : err.code === 'FORBIDDEN' ? ApiErrorCode.FORBIDDEN : ApiErrorCode.CONFLICT;
      throw apiError(status, code, err.message) as HttpException;
    }
  }

  /** The call line in the conversation ("Appel vidéo manqué", "Appel audio · 4 min"), pushed to both parties. */
  private async writeLog(call: CallRecord): Promise<void> {
    const info = callLogInfo(call);
    const row = await this.prisma.chatMessage.create({
      data: {
        id: randomUUID(),
        senderUserId: call.callerUserId,
        recipientMoodleUserId: call.callee.moodleUserId,
        conversationKey: call.conversationKey,
        body: callLogBody(info),
        kind: 'call',
        meta: { ...info },
        sentAt: new Date(call.endedAt ?? Date.now()),
        // Only a missed call is "unread" news for the person called.
        readAt: info.outcome === 'missed' ? null : new Date(),
      },
    });
    const dto: ChatMessageDto = {
      id: row.id, conversationKey: row.conversationKey, senderMoodleUserId: call.caller.moodleUserId, recipientMoodleUserId: row.recipientMoodleUserId,
      body: row.body, sentAt: row.sentAt.toISOString(), sync: 'synced', ...chatMessageExtras(row.kind, row.meta),
    };
    await this.realtime.deliverChat(dto);
  }

  /** Ends calls whose room emptied without a hangup (tab closed, crash, network lost for good). */
  private async watch(): Promise<void> {
    const now = Date.now();
    for (const call of this.registry.active()) {
      if (call.answeredAt === null || now - call.answeredAt < WATCH_GRACE_MS) continue;
      const count = await this.realtime.participantCount(callRoom(call.id));
      if (count === null || count >= 2) {
        this.strikes.delete(call.id);
        continue;
      }
      const strikes = (this.strikes.get(call.id) ?? 0) + 1;
      this.strikes.set(call.id, strikes);
      if (count === 0 || strikes >= 2) this.registry.endById(call.id, 'completed');
    }
  }
}
