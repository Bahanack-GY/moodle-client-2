import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CurrentUser } from '@mc/core';
import type { AuthUser, ConflictNoteDto, SyncStateDto } from '@mc/types';
import { SyncEngine } from './sync-engine.service.ts';

/** Drives the always-visible sync indicator (Nielsen #1) and S12 conflict notices. */
@Controller('sync')
export class SyncController {
  constructor(@Inject(SyncEngine) private readonly engine: SyncEngine) {}

  @Get('status')
  status(@CurrentUser() user: AuthUser): Promise<SyncStateDto> {
    return this.engine.status(user.id);
  }

  @Post('now')
  @HttpCode(200)
  now(@CurrentUser() user: AuthUser): Promise<SyncStateDto> {
    return this.engine.runNow(user.id);
  }

  @Get('conflicts')
  conflicts(@CurrentUser() user: AuthUser): Promise<ConflictNoteDto[]> {
    return this.engine.conflicts(user.id);
  }

  @Post('conflicts/:id/seen')
  @HttpCode(204)
  seen(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.engine.markConflictSeen(user.id, id);
  }
}
