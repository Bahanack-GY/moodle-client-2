import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsInt, Matches } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { CurrentUser } from '@mc/core';
import {
  MAX_CHAT_FILE_BYTES,
  chatMessageExtras,
  dmConversationKey,
  type AuthUser,
  type CallDto,
  type CallJoinDto,
  type CallMedia,
  type ChatMessageDto,
  type CurrentCallDto,
  type StartCallRequest,
} from '@mc/types';
import { PrismaService } from '../prisma/prisma.service.ts';
import { RealtimeService } from '../realtime/realtime.service.ts';
import { CallsService } from './calls.service.ts';

class StartCallDto implements StartCallRequest {
  @IsInt() calleeMoodleUserId!: number;
  @IsIn(['audio', 'video']) media!: CallMedia;
}

class ChatFileUploadDto {
  /** Multipart fields are strings. */
  @Matches(/^\d{1,10}$/) recipientMoodleUserId!: string;
}

/** Calls (ADR-010). Every route needs the network: there is no offline call. */
@Controller('calls')
export class CallsController {
  constructor(@Inject(CallsService) private readonly calls: CallsService) {}

  @Post()
  start(@CurrentUser() user: AuthUser, @Body() dto: StartCallDto): Promise<CallJoinDto> {
    return this.calls.start(user, dto);
  }

  /** My ringing or active call (a client that just connected, or missed the ring packet). */
  @Get('current')
  current(@CurrentUser() user: AuthUser): CurrentCallDto {
    return { call: this.calls.current(user) };
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<CallJoinDto> {
    return this.calls.accept(user, id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  decline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): CallDto {
    return this.calls.decline(user, id);
  }

  @Post(':id/hangup')
  @HttpCode(200)
  hangup(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): CallDto {
    return this.calls.hangup(user, id);
  }
}

interface FileResponse {
  setHeader(name: string, value: string): void;
  end(data: Buffer | Uint8Array): void;
}

/**
 * Files shared in a conversation, from the thread or from a call (ADR-010).
 * The bytes stay on central; the conversation gets a message of kind 'file'.
 */
@Controller('chat/files')
export class ChatFilesController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(CallsService) private readonly calls: CallsService,
  ) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CHAT_FILE_BYTES, files: 1 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChatFileUploadDto,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer; size: number } | undefined,
  ): Promise<ChatMessageDto> {
    if (!file) throw new BadRequestException('A file is required (multipart field "file")');
    if (file.size === 0) throw new BadRequestException('The file is empty');
    const recipient = Number(dto.recipientMoodleUserId);
    if (recipient === user.moodleUserId) throw new BadRequestException('Choose someone else');
    await this.calls.ensureReachable(user, recipient);
    // Multer decodes the name as latin1; browsers send UTF-8 (accents in French file names).
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200) || 'fichier';
    const conversationKey = dmConversationKey(user.moodleUserId, recipient);
    const meta = { id: randomUUID(), filename, mimeType: file.mimetype || null, size: file.size };
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.chatFile.create({
        data: { id: meta.id, uploaderUserId: user.id, conversationKey, filename, mimeType: meta.mimeType, fileSize: file.size, data: new Uint8Array(file.buffer) },
      });
      return tx.chatMessage.create({
        data: { id: randomUUID(), senderUserId: user.id, recipientMoodleUserId: recipient, conversationKey, body: `Fichier\u00a0: ${filename}`, kind: 'file', meta },
      });
    });
    const msg: ChatMessageDto = {
      id: row.id, conversationKey, senderMoodleUserId: user.moodleUserId, recipientMoodleUserId: recipient,
      body: row.body, sentAt: row.sentAt.toISOString(), sync: 'synced', ...chatMessageExtras(row.kind, row.meta),
    };
    void this.realtime.deliverChat(msg);
    return msg;
  }

  @Get(':id/content')
  async content(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: FileResponse): Promise<void> {
    const f = await this.prisma.chatFile.findUnique({ where: { id } });
    // Only the two people of the conversation; others get the same 404 as a wrong id.
    if (!f || !f.conversationKey.split(':').slice(1).map(Number).includes(user.moodleUserId)) throw new NotFoundException('File not found');
    res.setHeader('Content-Type', f.mimeType ?? 'application/octet-stream');
    const ascii = f.filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(f.data));
  }
}
