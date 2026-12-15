import { Controller, Get, Inject } from '@nestjs/common';
import { CurrentUser } from '@mc/core';
import type { AuthUser, RealtimeTokenDto } from '@mc/types';
import { RealtimeService } from './realtime.service.ts';

@Controller('chat')
export class RealtimeController {
  constructor(@Inject(RealtimeService) private readonly realtime: RealtimeService) {}

  /** A receive-only token for the caller's own inbox room. */
  @Get('realtime-token')
  token(@CurrentUser() user: AuthUser): Promise<RealtimeTokenDto> {
    return this.realtime.tokenFor(user);
  }
}
