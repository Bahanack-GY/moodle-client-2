import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  UserRole,
  type AssignmentDto,
  type AuthUser,
  type CalendarEventDto,
  type ChatContactDto,
  type ChatMessageDto,
  type ConversationDto,
  type GradeDto,
  type GradebookOverviewDto,
  type GradingItemDto,
  type MediaFileDto,
  type QuizAttemptDto,
  type QuizDto,
  type SubmissionDto,
} from '@mc/types';
import { CurrentUser, Roles } from '../auth/decorators.ts';
import { CalendarEventInputDto, GradeSubmissionDto, SaveQuizAnswersDto, SaveSubmissionDto, SendChatMessageDto } from './domain.dto.ts';
import {
  ASSIGNMENTS_PORT,
  CHAT_PORT,
  EVENTS_PORT,
  FILES_PORT,
  GRADES_PORT,
  GRADING_PORT,
  QUIZZES_PORT,
  type QuizzesPort,
  MAX_SUBMISSION_FILE_BYTES,
  type AssignmentsPort,
  type ChatPort,
  type EventsPort,
  type FilesPort,
  type GradesPort,
  type GradingPort,
} from './domain.ports.ts';

const found = <T>(v: T | null, what: string): T => {
  if (v === null) throw new NotFoundException(`${what} not found`);
  return v;
};
const optionalUuid = (v: string | undefined, name: string) => {
  if (v !== undefined && !/^[0-9a-f-]{36}$/i.test(v)) throw new BadRequestException(`${name} must be a UUID`);
  return v;
};

@Controller('assignments')
export class AssignmentsController {
  constructor(@Inject(ASSIGNMENTS_PORT) private readonly port: AssignmentsPort) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('courseId') courseId?: string): Promise<AssignmentDto[]> {
    return this.port.list(user, optionalUuid(courseId, 'courseId'));
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<AssignmentDto> {
    return found(await this.port.get(user, id), 'Assignment');
  }

  @Put(':id/submission')
  async save(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveSubmissionDto,
  ): Promise<SubmissionDto> {
    return found(await this.port.saveSubmission(user, id, dto), 'Assignment');
  }

  @Post(':id/submission/files')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SUBMISSION_FILE_BYTES, files: 1 } }))
  async attach(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined,
  ): Promise<SubmissionDto> {
    if (!file) throw new BadRequestException('A file is required (multipart field "file")');
    // Multer decodes the name as latin1; browsers send UTF-8 (accents in French file names).
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200);
    return found(await this.port.attachFile(user, id, { filename, mimeType: file.mimetype || null, data: file.buffer }), 'Assignment');
  }

  @Delete(':id/submission/files/:fileId')
  async detach(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<SubmissionDto> {
    return found(await this.port.removeFile(user, id, fileId), 'File');
  }
}

@Controller('quizzes')
export class QuizzesController {
  constructor(@Inject(QUIZZES_PORT) private readonly port: QuizzesPort) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('courseId') courseId?: string): Promise<QuizDto[]> {
    return this.port.list(user, optionalUuid(courseId, 'courseId'));
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<QuizDto> {
    return found(await this.port.get(user, id), 'Quiz');
  }

  /** Needs the network once: start (or resume) the attempt and download its questions. */
  @Post(':id/attempts')
  async prepare(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<QuizAttemptDto> {
    return found(await this.port.prepare(user, id), 'Quiz');
  }
}

@Controller('quiz-attempts')
export class QuizAttemptsController {
  constructor(@Inject(QUIZZES_PORT) private readonly port: QuizzesPort) {}

  @Put(':id')
  async save(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveQuizAnswersDto): Promise<QuizAttemptDto> {
    return found(await this.port.saveAnswers(user, id, dto), 'Quiz attempt');
  }
}

/** Teacher grading. Students are refused by the RolesGuard (403). */
@Controller('grading')
@Roles(UserRole.TEACHER, UserRole.ADMIN)
export class GradingController {
  constructor(@Inject(GRADING_PORT) private readonly port: GradingPort) {}

  @Get('queue')
  queue(@CurrentUser() user: AuthUser, @Query('assignmentId') assignmentId?: string): Promise<GradingItemDto[]> {
    return this.port.queue(user, optionalUuid(assignmentId, 'assignmentId'));
  }

  @Put(':submissionId')
  async grade(
    @CurrentUser() user: AuthUser,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Body() dto: GradeSubmissionDto,
  ): Promise<GradingItemDto> {
    return found(await this.port.grade(user, submissionId, dto), 'Submission');
  }
}

@Controller('grades')
export class GradesController {
  constructor(@Inject(GRADES_PORT) private readonly port: GradesPort) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('courseId') courseId?: string): Promise<GradeDto[]> {
    return this.port.list(user, optionalUuid(courseId, 'courseId'));
  }

  /** Teacher gradebook: the course's students × its assignments. */
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  @Get(':courseId/overview')
  async overview(@CurrentUser() user: AuthUser, @Param('courseId', ParseUUIDPipe) courseId: string): Promise<GradebookOverviewDto> {
    const book = await this.port.overview(user, courseId);
    if (!book) throw new NotFoundException('Course not found');
    return book;
  }
}

@Controller('events')
export class EventsController {
  constructor(@Inject(EVENTS_PORT) private readonly port: EventsPort) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('from') from?: string, @Query('to') to?: string): Promise<CalendarEventDto[]> {
    const d = (v: string | undefined, n: string) => {
      if (v === undefined) return undefined;
      const x = new Date(v);
      if (Number.isNaN(x.getTime())) throw new BadRequestException(`${n} must be an ISO date`);
      return x;
    };
    return this.port.list(user, { from: d(from, 'from'), to: d(to, 'to') });
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CalendarEventInputDto): Promise<CalendarEventDto> {
    return this.port.create(user, dto);
  }

  @Put(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CalendarEventInputDto,
  ): Promise<CalendarEventDto> {
    return found(await this.port.update(user, id, dto), 'Event');
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    if (!(await this.port.remove(user, id))) throw new NotFoundException('Event not found');
  }
}

@Controller('chat')
export class ChatController {
  constructor(@Inject(CHAT_PORT) private readonly port: ChatPort) {}

  @Get('conversations')
  conversations(@CurrentUser() user: AuthUser): Promise<ConversationDto[]> {
    return this.port.conversations(user);
  }

  @Get('contacts')
  contacts(@CurrentUser() user: AuthUser): Promise<ChatContactDto[]> {
    return this.port.contacts(user);
  }

  @Get('conversations/:key/messages')
  messages(@CurrentUser() user: AuthUser, @Param('key') key: string): Promise<ChatMessageDto[]> {
    if (!/^dm:\d+:\d+$/.test(key)) throw new BadRequestException('Invalid conversation key');
    return this.port.messages(user, key);
  }

  @Post('messages')
  send(@CurrentUser() user: AuthUser, @Body() dto: SendChatMessageDto): Promise<ChatMessageDto> {
    return this.port.send(user, dto);
  }
}

/** Minimal response surface so @mc/core doesn't depend on express types. */
interface FileResponse {
  setHeader(name: string, value: string): void;
  end(data: Buffer): void;
}

@Controller('files')
export class FilesController {
  constructor(@Inject(FILES_PORT) private readonly port: FilesPort) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('courseId') courseId?: string): Promise<MediaFileDto[]> {
    return this.port.list(user, optionalUuid(courseId, 'courseId'));
  }

  @Post(':id/download')
  @HttpCode(200)
  async download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<MediaFileDto> {
    return found(await this.port.download(user, id), 'File');
  }

  @Delete(':id/download')
  async removeDownload(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<MediaFileDto> {
    return found(await this.port.removeDownload(user, id), 'File');
  }

  @Get(':id/content')
  async content(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: FileResponse): Promise<void> {
    const file = found(await this.port.content(user, id), 'File');
    res.setHeader('Content-Type', file.mimeType ?? 'application/octet-stream');
    // RFC 6266: ASCII fallback + UTF-8 name, and never let the browser sniff/execute it inline as HTML.
    const ascii = file.filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
    res.setHeader('Content-Disposition', `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(file.data);
  }
}
