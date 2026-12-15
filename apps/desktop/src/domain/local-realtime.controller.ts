import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { IsIn, IsInt, IsISO8601, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { CurrentUser } from '@mc/core';
import type { AuthUser, ChatCallInfo, ChatFileInfo, ChatMessageKind, RealtimeTokenDto } from '@mc/types';
import { CentralClient } from '../central/central-client.ts';
import { Databases } from '../db/databases.service.ts';
import { SyncEngine } from '../sync/sync-engine.service.ts';

class InboundMessageDto {
  @IsUUID() id!: string;
  @Matches(/^dm:\d+:\d+$/) conversationKey!: string;
  @IsInt() senderMoodleUserId!: number;
  @IsInt() recipientMoodleUserId!: number;
  @IsString() @IsNotEmpty() @MaxLength(4000) body!: string;
  @IsISO8601() sentAt!: string;
  /** The renderer hands over the ChatMessageDto as received: these are part of it. */
  @IsOptional() @IsIn(['synced', 'pending', 'conflict']) sync?: string;
  @IsOptional() @IsIn(['text', 'call', 'file']) kind?: ChatMessageKind;
  @IsOptional() @IsObject() call?: ChatCallInfo | null;
  @IsOptional() @IsObject() file?: ChatFileInfo | null;
}

/**
 * Desktop side of realtime chat (ADR-005). The renderer connects to LiveKit
 * with a token relayed from central, and hands each received message to the
 * local backend so it shows instantly; the next sync confirms it anyway.
 */
@Controller('chat')
export class LocalRealtimeController {
  constructor(
    @Inject(CentralClient) private readonly central: CentralClient,
    @Inject(SyncEngine) private readonly sync: SyncEngine,
    @Inject(Databases) private readonly dbs: Databases,
  ) {}

  @Get('realtime-token')
  async token(@CurrentUser() user: AuthUser): Promise<RealtimeTokenDto> {
    try {
      return await this.central.realtimeToken(await this.sync.centralAccessToken(user.id));
    } catch {
      return { enabled: false }; // offline: realtime simply isn't available, sync still is
    }
  }

  @Post('inbound')
  @HttpCode(204)
  async inbound(@CurrentUser() user: AuthUser, @Body() m: InboundMessageDto): Promise<void> {
    // Only messages addressed to/from this user, in their own conversation key.
    const parties = m.conversationKey.split(':').slice(1).map(Number);
    if (!parties.includes(user.moodleUserId) || (m.senderMoodleUserId !== user.moodleUserId && m.recipientMoodleUserId !== user.moodleUserId)) return;
    const db = await this.dbs.forProfile(user.id);
    const existing = await db.chatMessage.findUnique({ where: { id: m.id } });
    if (existing) return; // already have it (our own message, or delivered by sync)
    // Call lines and shared files (ADR-010): stored like sync stores them (meta as a JSON string).
    const meta = m.kind === 'call' && m.call ? JSON.stringify(m.call) : m.kind === 'file' && m.file ? JSON.stringify(m.file) : null;
    await db.chatMessage.create({
      data: {
        id: m.id, conversationKey: m.conversationKey, senderMoodleUserId: m.senderMoodleUserId,
        recipientMoodleUserId: m.recipientMoodleUserId, body: m.body, sentAt: new Date(m.sentAt), syncStatus: 'SYNCED',
        kind: meta ? m.kind! : 'text', meta,
      },
    });
  }
}
