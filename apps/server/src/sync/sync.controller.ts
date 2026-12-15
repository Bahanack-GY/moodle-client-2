import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser, MAX_SUBMISSION_FILE_BYTES } from '@mc/core';
import type { AuthUser, SyncPullResponse, SyncPushResponse } from '@mc/types';
import { PrismaService } from '../prisma/prisma.service.ts';
import { SyncPullService } from './sync-pull.service.ts';
import { SyncPushService } from './sync-push.service.ts';
import { SyncPushDto } from './sync.dto.ts';

/** The sync hub the desktop engine talks to (ADR-004). */
@Controller('sync')
export class SyncController {
  constructor(
    @Inject(SyncPullService) private readonly pullService: SyncPullService,
    @Inject(SyncPushService) private readonly pushService: SyncPushService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  /** GET /sync/pull?since=<ISO> — omit `since` for a full first sync. */
  @Get('pull')
  pull(@CurrentUser() user: AuthUser, @Query('since') since?: string): Promise<SyncPullResponse> {
    let date: Date | null = null;
    if (since) {
      date = new Date(since);
      if (Number.isNaN(date.getTime())) throw new BadRequestException('`since` must be an ISO date');
    }
    return this.pullService.pull(user, date);
  }

  @Post('push')
  @HttpCode(200)
  push(@CurrentUser() user: AuthUser, @Body() dto: SyncPushDto): Promise<SyncPushResponse> {
    return this.pushService.push(user, dto.changes);
  }

  /**
   * Step 1 of pushing a submission with files: the bytes, keyed by the
   * client's file id (idempotent: re-uploading the same id replaces it).
   */
  @Put('uploads/:fileId')
  @HttpCode(204)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SUBMISSION_FILE_BYTES, files: 1 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer; size: number } | undefined,
  ): Promise<void> {
    if (!file) throw new BadRequestException('A file is required (multipart field "file")');
    const owner = await this.prisma.submissionUpload.findUnique({ where: { id: fileId }, select: { userId: true } });
    if (owner && owner.userId !== user.id) throw new BadRequestException('File id already used');
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200);
    const data = { userId: user.id, filename, mimeType: file.mimetype || null, fileSize: file.size, data: new Uint8Array(file.buffer) };
    await this.prisma.submissionUpload.upsert({ where: { id: fileId }, create: { id: fileId, ...data }, update: data });
  }
}
