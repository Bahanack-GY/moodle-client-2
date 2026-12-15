import {
  BadRequestException, Body, Controller, Get, HttpCode, HttpException, Inject, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsInt, Matches } from 'class-validator';
import { CurrentUser } from '@mc/core';
import {
  ApiErrorCode,
  MAX_CHAT_FILE_BYTES,
  type AuthUser,
  type CallDto,
  type CallJoinDto,
  type CallMedia,
  type ChatMessageDto,
  type CurrentCallDto,
  type StartCallRequest,
} from '@mc/types';
import { CentralApiError, CentralClient, CentralUnreachableError } from '../central/central-client.ts';
import { Databases } from '../db/databases.service.ts';
import { DeviceNotLinkedError, SyncEngine } from '../sync/sync-engine.service.ts';

class StartCallDto implements StartCallRequest {
  @IsInt() calleeMoodleUserId!: number;
  @IsIn(['audio', 'video']) media!: CallMedia;
}

class ChatFileUploadDto {
  @Matches(/^\d{1,10}$/) recipientMoodleUserId!: string;
}

interface FileResponse {
  setHeader(name: string, value: string): void;
  end(data: Buffer): void;
}

/**
 * Calls and shared files on the desktop (ADR-010). They need the network, so
 * the local backend relays them to central with the profile's token; offline
 * they answer CENTRAL_UNREACHABLE (the UI disables them before that).
 */
@Controller()
export class LocalCallsController {
  constructor(
    @Inject(CentralClient) private readonly central: CentralClient,
    @Inject(SyncEngine) private readonly sync: SyncEngine,
    @Inject(Databases) private readonly dbs: Databases,
  ) {}

  @Post('calls')
  start(@CurrentUser() user: AuthUser, @Body() dto: StartCallDto): Promise<CallJoinDto> {
    return this.relay(user, (t) => this.central.relay<CallJoinDto>('POST', '/calls', t, { calleeMoodleUserId: dto.calleeMoodleUserId, media: dto.media }));
  }

  @Get('calls/current')
  current(@CurrentUser() user: AuthUser): Promise<CurrentCallDto> {
    return this.relay(user, (t) => this.central.relay<CurrentCallDto>('GET', '/calls/current', t));
  }

  @Post('calls/:id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<CallJoinDto> {
    return this.relay(user, (t) => this.central.relay<CallJoinDto>('POST', `/calls/${id}/accept`, t));
  }

  @Post('calls/:id/decline')
  @HttpCode(200)
  decline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<CallDto> {
    return this.relay(user, (t) => this.central.relay<CallDto>('POST', `/calls/${id}/decline`, t));
  }

  @Post('calls/:id/hangup')
  @HttpCode(200)
  hangup(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<CallDto> {
    return this.relay(user, (t) => this.central.relay<CallDto>('POST', `/calls/${id}/hangup`, t));
  }

  /** Send a file: stored on central, and the message is kept here at once (sync would bring it anyway). */
  @Post('chat/files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CHAT_FILE_BYTES, files: 1 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChatFileUploadDto,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined,
  ): Promise<ChatMessageDto> {
    if (!file) throw new BadRequestException('A file is required (multipart field "file")');
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const msg = await this.relay(user, (t) =>
      this.central.uploadChatFile<ChatMessageDto>(t, { recipientMoodleUserId: Number(dto.recipientMoodleUserId), filename, mimeType: file.mimetype || null, data: file.buffer }),
    );
    const db = await this.dbs.forProfile(user.id);
    if (!(await db.chatMessage.findUnique({ where: { id: msg.id } }))) {
      await db.chatMessage.create({
        data: {
          id: msg.id, conversationKey: msg.conversationKey, senderMoodleUserId: msg.senderMoodleUserId, recipientMoodleUserId: msg.recipientMoodleUserId,
          body: msg.body, sentAt: new Date(msg.sentAt), syncStatus: 'SYNCED', kind: 'file', meta: msg.file ? JSON.stringify(msg.file) : null,
        },
      });
    }
    return msg;
  }

  @Get('chat/files/:id/content')
  async content(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: FileResponse): Promise<void> {
    const f = await this.relay(user, (t) => this.central.chatFileContent(t, id));
    res.setHeader('Content-Type', f.contentType ?? 'application/octet-stream');
    if (f.disposition) res.setHeader('Content-Disposition', f.disposition);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(f.data);
  }

  private async relay<T>(user: AuthUser, fn: (token: string) => Promise<T>): Promise<T> {
    try {
      return await fn(await this.sync.centralAccessToken(user.id));
    } catch (err) {
      if (err instanceof CentralApiError) throw new HttpException({ statusCode: err.status, code: err.code, message: err.message }, err.status);
      if (err instanceof DeviceNotLinkedError) {
        throw new HttpException({ statusCode: 409, code: ApiErrorCode.DEVICE_NOT_LINKED, message: 'This device is no longer linked to the account' }, 409);
      }
      if (err instanceof CentralUnreachableError) {
        throw new HttpException({ statusCode: 503, code: ApiErrorCode.CENTRAL_UNREACHABLE, message: 'Calls and file sharing need a connection' }, 503);
      }
      throw err;
    }
  }
}
