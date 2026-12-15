import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AccessToken, DataPacket_Kind, RoomServiceClient } from 'livekit-server-sdk';
import { CHAT_REALTIME_TOPIC, type AuthUser, type ChatMessageDto, type RealtimeTokenDto } from '@mc/types';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';

export const inboxRoom = (moodleUserId: number) => `inbox:${moodleUserId}`;

/**
 * Realtime chat delivery over LiveKit (ADR-005). Our databases are the source
 * of truth; this only pushes new messages to whoever is online right now.
 *  - Each user joins a personal inbox room with a RECEIVE-ONLY token, so no
 *    client can publish into someone's inbox: only the server sends.
 *  - Failures are swallowed: offline recipients get the message via sync.
 * Call signalling (ADR-010) uses the same inboxes, on its own topic.
 */
@Injectable()
export class RealtimeService {
  private readonly log = new Logger(RealtimeService.name);
  private readonly rooms: RoomServiceClient | null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    const lk = config.livekit;
    this.rooms = lk ? new RoomServiceClient(lk.apiUrl, lk.apiKey, lk.apiSecret) : null;
  }

  get enabled(): boolean {
    return this.rooms !== null;
  }

  async tokenFor(user: AuthUser): Promise<RealtimeTokenDto> {
    const lk = this.config.livekit;
    if (!lk) return { enabled: false };
    const room = inboxRoom(user.moodleUserId);
    // Unique per connection: LiveKit disconnects a participant when another joins with the same
    // identity, so a user on desktop + browser at once would keep kicking each other out.
    const identity = `user:${user.id}:${randomUUID().slice(0, 8)}`;
    const at = new AccessToken(lk.apiKey, lk.apiSecret, { identity, name: user.name, ttl: '1h' });
    at.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: false, canPublishData: false });
    return { enabled: true, url: lk.wsUrl, token: await at.toJwt(), room };
  }

  /**
   * A token for one call room (ADR-010): publish audio/video/screen, subscribe.
   * The identity carries the Moodle user id so the other side can tell who is who.
   */
  async callToken(user: AuthUser, room: string): Promise<{ url: string; token: string }> {
    const lk = this.config.livekit;
    if (!lk) throw new Error('LiveKit is not configured');
    const identity = `u${user.moodleUserId}:${randomUUID().slice(0, 8)}`;
    const at = new AccessToken(lk.apiKey, lk.apiSecret, { identity, name: user.name, ttl: '4h', metadata: JSON.stringify({ moodleUserId: user.moodleUserId }) });
    at.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: true, canPublishData: true });
    return { url: lk.wsUrl, token: await at.toJwt() };
  }

  /** Best effort: deliver a new message to the recipient's and the sender's inboxes. */
  async deliverChat(message: ChatMessageDto): Promise<void> {
    await this.sendToInboxes([message.recipientMoodleUserId, message.senderMoodleUserId], CHAT_REALTIME_TOPIC, message);
  }

  /** Best effort: one reliable data packet to each user's inbox room (every device they have online). */
  async sendToInboxes(moodleUserIds: number[], topic: string, data: unknown): Promise<void> {
    if (!this.rooms) return;
    const payload = new TextEncoder().encode(JSON.stringify(data));
    if (payload.byteLength > 14_000) return; // LiveKit reliable packets are capped (~15 KiB); sync will deliver it
    const targets = new Set(moodleUserIds.map(inboxRoom));
    await Promise.all(
      [...targets].map((room) =>
        this.rooms!.sendData(room, payload, DataPacket_Kind.RELIABLE, { topic }).catch((err: unknown) => {
          // Typically "room not found": nobody of that inbox is online. Not an error.
          this.log.debug(`realtime delivery to ${room} skipped: ${(err as Error).message}`);
        }),
      ),
    );
  }

  /** How many participants are in a room right now (0 when the room does not exist). */
  async participantCount(room: string): Promise<number | null> {
    if (!this.rooms) return null;
    try {
      return (await this.rooms.listParticipants(room)).length;
    } catch {
      return 0; // "room not found": everybody left
    }
  }

  /** Close a room: every participant is disconnected (end of a call). */
  async closeRoom(room: string): Promise<void> {
    if (!this.rooms) return;
    await this.rooms.deleteRoom(room).catch(() => {});
  }
}
