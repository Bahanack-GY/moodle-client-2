import { Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { CurrentUser } from '@mc/core';
import type { AuthUser } from '@mc/types';
import { MoodleMirrorService, type MirrorResult } from '../mirror/moodle-mirror.service.ts';

/** Central-only: refresh the caller's Moodle mirror now (the web app's "Actualiser"). */
@Controller('courses')
export class CourseImportController {
  constructor(@Inject(MoodleMirrorService) private readonly mirror: MoodleMirrorService) {}

  @Post('refresh')
  @HttpCode(200)
  refresh(@CurrentUser() user: AuthUser): Promise<MirrorResult> {
    return this.mirror.refresh(user);
  }
}
