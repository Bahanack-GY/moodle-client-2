import { Body, Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { CurrentUser, MAX_SUBMISSION_FILE_BYTES, Roles } from '@mc/core';
import { UserRole, type AssignmentEditorDto, type AuthUser, type AuthoringResultDto, type AuthoringStatusDto, type CreateContentRequest, type QuizEditorDto } from '@mc/types';
import { AuthoringService } from './authoring.service.ts';

type Multipart = { originalname: string; mimetype: string; buffer: Buffer };

/**
 * Teacher authoring (ADR-011). Online only. Bodies are typed `unknown` and
 * read field by field in the service (the shared validators in @mc/types),
 * so the global whitelist pipe does not apply here.
 */
@Controller('authoring')
@Roles(UserRole.TEACHER, UserRole.ADMIN)
export class AuthoringController {
  constructor(@Inject(AuthoringService) private readonly authoring: AuthoringService) {}

  @Get('status')
  status(@CurrentUser() user: AuthUser): Promise<AuthoringStatusDto> {
    return this.authoring.status(user);
  }

  @Post('courses/:courseId/sections')
  addSection(@CurrentUser() user: AuthUser, @Param('courseId', ParseUUIDPipe) courseId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.addSection(user, courseId, field(body, 'name'));
  }

  @Patch('sections/:sectionId')
  renameSection(@CurrentUser() user: AuthUser, @Param('sectionId', ParseUUIDPipe) sectionId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.renameSection(user, sectionId, field(body, 'name'));
  }

  @Delete('sections/:sectionId')
  deleteSection(@CurrentUser() user: AuthUser, @Param('sectionId', ParseUUIDPipe) sectionId: string): Promise<AuthoringResultDto> {
    return this.authoring.deleteSection(user, sectionId);
  }

  @Post('courses/:courseId/contents')
  addContent(@CurrentUser() user: AuthUser, @Param('courseId', ParseUUIDPipe) courseId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.addContent(user, courseId, (body ?? {}) as Partial<CreateContentRequest>);
  }

  @Post('courses/:courseId/files')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: MAX_SUBMISSION_FILE_BYTES, files: 10 } }))
  addFiles(
    @CurrentUser() user: AuthUser,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @Body() body: unknown,
    @UploadedFiles() files: Multipart[] | undefined,
  ): Promise<AuthoringResultDto> {
    const list = (files ?? []).map((f) => ({
      // Multer decodes the name as latin1; browsers send UTF-8 (accents in French file names).
      filename: Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200),
      mimeType: f.mimetype || null,
      data: f.buffer,
    }));
    return this.authoring.addFiles(user, courseId, field(body, 'sectionId') || undefined, field(body, 'name') || undefined, list);
  }

  @Patch('modules/:moduleId')
  updateModule(@CurrentUser() user: AuthUser, @Param('moduleId', ParseUUIDPipe) moduleId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    const b = (body ?? {}) as { name?: unknown; visible?: unknown };
    return this.authoring.updateModule(user, moduleId, { name: b.name, visible: b.visible });
  }

  @Delete('modules/:moduleId')
  deleteModule(@CurrentUser() user: AuthUser, @Param('moduleId', ParseUUIDPipe) moduleId: string): Promise<AuthoringResultDto> {
    return this.authoring.deleteModule(user, moduleId);
  }

  @Post('courses/:courseId/quizzes')
  createQuiz(@CurrentUser() user: AuthUser, @Param('courseId', ParseUUIDPipe) courseId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.createQuiz(user, courseId, body);
  }

  @Get('quizzes/:moduleId')
  getQuiz(@CurrentUser() user: AuthUser, @Param('moduleId', ParseUUIDPipe) moduleId: string): Promise<QuizEditorDto> {
    return this.authoring.getQuiz(user, moduleId);
  }

  @Put('quizzes/:moduleId')
  updateQuiz(@CurrentUser() user: AuthUser, @Param('moduleId', ParseUUIDPipe) moduleId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.updateQuiz(user, moduleId, body);
  }

  // Assignments (ADR-015). Not /assignments/:id: that is the student / grading view (core).
  @Post('courses/:courseId/assignments')
  createAssignment(@CurrentUser() user: AuthUser, @Param('courseId', ParseUUIDPipe) courseId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.createAssignment(user, courseId, body);
  }

  @Get('assignments/:moduleId')
  getAssignment(@CurrentUser() user: AuthUser, @Param('moduleId', ParseUUIDPipe) moduleId: string): Promise<AssignmentEditorDto> {
    return this.authoring.getAssignment(user, moduleId);
  }

  @Put('assignments/:moduleId')
  updateAssignment(@CurrentUser() user: AuthUser, @Param('moduleId', ParseUUIDPipe) moduleId: string, @Body() body: unknown): Promise<AuthoringResultDto> {
    return this.authoring.updateAssignment(user, moduleId, body);
  }
}

function field(body: unknown, name: string): string {
  const v = body && typeof body === 'object' ? (body as Record<string, unknown>)[name] : undefined;
  return typeof v === 'string' ? v : '';
}
