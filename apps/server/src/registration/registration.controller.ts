import {
  Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Res, UploadedFiles, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, Validate,
  type ValidatorConstraintInterface, ValidatorConstraint,
} from 'class-validator';
import { CurrentUser, Public, Roles } from '@mc/core';
import {
  isStrongPassword,
  MAX_REGISTRATION_FILE_BYTES,
  MOODLE_USERNAME_PATTERN,
  UserRole,
  type ApproveTeacherApplicationRequest,
  type AuthUser,
  type BulkDecideEnrolmentRequests,
  type BulkDecisionResultDto,
  type CatalogueCourseDto,
  type EnrolmentWindowDto,
  type ReviewableCourseDto,
  type UpdateEnrolmentWindowRequest,
  type CreateEnrolmentRequest,
  type DecideEnrolmentRequest,
  type EnrolmentRequestDto,
  type LoginResponse,
  type RejectTeacherApplicationRequest,
  type StudentSignupRequest,
  type TeacherApplicationDto,
  type TeacherApplicationReceiptDto,
  type TeacherApplicationRequest,
  type TeacherApplicationSummaryDto,
  type TeacherDocumentKind,
} from '@mc/types';
import { RegistrationService, type UploadedDocument } from './registration.service.ts';

/** Sign-ups per hour per IP, for each form (default 5). Raised only for automated test runs. */
const SIGNUPS_PER_HOUR = Number(process.env.REGISTRATION_RATE_LIMIT_PER_HOUR ?? 5);

@ValidatorConstraint({ name: 'strongPassword' })
class StrongPassword implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && isStrongPassword(v);
  }
  defaultMessage() {
    return 'password must have 8+ characters with an uppercase letter, a lowercase letter, a digit and a symbol';
  }
}

class StudentSignupDto implements StudentSignupRequest {
  @IsString() @IsNotEmpty() @MaxLength(100) firstname!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) lastname!: string;
  @IsEmail() @MaxLength(100) email!: string;
  @IsString() @Matches(MOODLE_USERNAME_PATTERN) username!: string;
  @IsString() @MaxLength(256) @Validate(StrongPassword) password!: string;
}

/** Multipart fields: everything arrives as a string. */
class TeacherApplicationFormDto implements TeacherApplicationRequest {
  @IsString() @IsNotEmpty() @MaxLength(100) firstname!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) lastname!: string;
  @IsEmail() @MaxLength(100) email!: string;
  @IsString() @Matches(/^\+?[0-9 ().-]{6,25}$/) phone!: string;
  @IsString() @Matches(MOODLE_USERNAME_PATTERN) username!: string;
  @IsString() @MaxLength(256) @Validate(StrongPassword) password!: string;
  @IsString() @IsNotEmpty() @MaxLength(200) institution!: string;
  @IsString() @IsNotEmpty() @MaxLength(500) subjects!: string;
  @IsOptional() @IsString() @MaxLength(1000) message?: string;
}

class CreateEnrolmentRequestDto implements CreateEnrolmentRequest {
  @IsInt() @Type(() => Number) moodleCourseId!: number;
  @IsOptional() @IsString() @MaxLength(500) message?: string;
}

class DecideDto implements DecideEnrolmentRequest {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class BulkDecideDto implements BulkDecideEnrolmentRequests {
  @IsIn(['APPROVE', 'REJECT']) action!: 'APPROVE' | 'REJECT';
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class UpdateWindowDto implements UpdateEnrolmentWindowRequest {
  @IsBoolean() open!: boolean;
  /** null (or absent) = no start / no end. */
  @IsOptional() @IsISO8601({ strict: true }) opensAt!: string | null;
  @IsOptional() @IsISO8601({ strict: true }) closesAt!: string | null;
}

class ApproveApplicationDto implements ApproveTeacherApplicationRequest {
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) @Type(() => Number) courseMoodleIds?: number[];
}

class RejectApplicationDto implements RejectTeacherApplicationRequest {
  @IsString() @MinLength(3) @MaxLength(1000) reason!: string;
}

interface Multipart {
  originalname: string;
  buffer: Buffer;
  size: number;
}
type DocumentFields = Partial<Record<TeacherDocumentKind, Multipart[]>>;

interface FileResponse {
  setHeader(name: string, value: string): void;
  end(data: Buffer): void;
}

/** Public sign-up forms (ADR-013). Rate-limited per IP; closed when the Superadmin turns them off. */
@Controller('registration')
@UseGuards(ThrottlerGuard)
export class RegistrationController {
  constructor(@Inject(RegistrationService) private readonly registration: RegistrationService) {}

  @Public()
  @Throttle({ default: { limit: SIGNUPS_PER_HOUR, ttl: 3_600_000 } })
  @Post('students')
  signupStudent(@Body() dto: StudentSignupDto): Promise<LoginResponse> {
    return this.registration.signupStudent(dto);
  }

  @Public()
  @Throttle({ default: { limit: SIGNUPS_PER_HOUR, ttl: 3_600_000 } })
  @Post('teachers')
  @UseInterceptors(
    FileFieldsInterceptor(
      [{ name: 'identity', maxCount: 1 }, { name: 'credential', maxCount: 1 }, { name: 'other', maxCount: 1 }],
      { limits: { fileSize: MAX_REGISTRATION_FILE_BYTES, files: 3, fields: 20 } },
    ),
  )
  applyTeacher(@Body() dto: TeacherApplicationFormDto, @UploadedFiles() files: DocumentFields | undefined): Promise<TeacherApplicationReceiptDto> {
    const docs: UploadedDocument[] = [];
    for (const kind of ['identity', 'credential', 'other'] as const) {
      const f = files?.[kind]?.[0];
      // Multer decodes the name as latin1; browsers send UTF-8 (accents in French file names).
      if (f) docs.push({ kind, originalname: Buffer.from(f.originalname, 'latin1').toString('utf8'), buffer: f.buffer, size: f.size });
    }
    return this.registration.applyTeacher(dto, docs);
  }
}

/** Students browse the visible courses and ask to join; teachers of a course decide (ADR-013). */
@Controller()
export class EnrolmentRequestsController {
  constructor(@Inject(RegistrationService) private readonly registration: RegistrationService) {}

  @Roles(UserRole.STUDENT, UserRole.TEACHER)
  @Get('catalogue/courses')
  catalogue(@CurrentUser() user: AuthUser): Promise<CatalogueCourseDto[]> {
    return this.registration.catalogue(user);
  }

  @Get('enrolment-requests')
  mine(@CurrentUser() user: AuthUser): Promise<EnrolmentRequestDto[]> {
    return this.registration.myRequests(user);
  }

  @Roles(UserRole.STUDENT, UserRole.TEACHER)
  @Post('enrolment-requests')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateEnrolmentRequestDto): Promise<EnrolmentRequestDto> {
    return this.registration.createRequest(user, dto.moodleCourseId, dto.message);
  }

  @Post('enrolment-requests/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<EnrolmentRequestDto> {
    return this.registration.cancelRequest(user, id);
  }

  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  @Get('enrolment-requests/review')
  review(
    @CurrentUser() user: AuthUser,
    @Query('moodleCourseId') moodleCourseId?: string,
    @Query('status') status?: string,
  ): Promise<EnrolmentRequestDto[]> {
    const id = moodleCourseId && /^\d{1,10}$/.test(moodleCourseId) ? Number(moodleCourseId) : undefined;
    return this.registration.reviewQueue(user, id, status === 'DECIDED' ? 'DECIDED' : 'PENDING');
  }

  /** Several decisions at once; per-item results (ADR-014). Declared before :id routes. */
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  @Post('enrolment-requests/bulk')
  @HttpCode(200)
  bulk(@CurrentUser() user: AuthUser, @Body() dto: BulkDecideDto): Promise<BulkDecisionResultDto> {
    return this.registration.bulkDecide(user, dto.action, dto.ids, dto.reason);
  }

  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  @Post('enrolment-requests/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<EnrolmentRequestDto> {
    return this.registration.approveRequest(user, id);
  }

  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  @Post('enrolment-requests/:id/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto): Promise<EnrolmentRequestDto> {
    return this.registration.rejectRequest(user, id, dto.reason);
  }
}

/** Enrolment periods per course (ADR-014): the course's teachers, ADMIN and SUPERADMIN. */
@Controller('enrolment-windows')
@Roles(UserRole.TEACHER, UserRole.ADMIN)
export class EnrolmentWindowsController {
  constructor(@Inject(RegistrationService) private readonly registration: RegistrationService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<ReviewableCourseDto[]> {
    return this.registration.reviewableCourses(user);
  }

  @Get(':moodleCourseId')
  get(@CurrentUser() user: AuthUser, @Param('moodleCourseId', ParseIntPipe) id: number): Promise<EnrolmentWindowDto> {
    return this.registration.getWindow(user, id);
  }

  @Put(':moodleCourseId')
  update(@CurrentUser() user: AuthUser, @Param('moodleCourseId', ParseIntPipe) id: number, @Body() dto: UpdateWindowDto): Promise<EnrolmentWindowDto> {
    return this.registration.updateWindow(user, id, { open: dto.open, opensAt: dto.opensAt ?? null, closesAt: dto.closesAt ?? null });
  }
}

/** Teacher applications with their identity documents: SUPERADMIN only (KYC data, ADR-013). */
@Controller('admin/teacher-applications')
@Roles(UserRole.SUPERADMIN)
export class TeacherApplicationsController {
  constructor(@Inject(RegistrationService) private readonly registration: RegistrationService) {}

  @Get()
  list(@Query('status') status?: string): Promise<TeacherApplicationSummaryDto[]> {
    return this.registration.listApplications(status === 'DECIDED' ? 'DECIDED' : 'PENDING');
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<TeacherApplicationDto> {
    return this.registration.application(id);
  }

  @Get(':id/documents/:docId')
  async document(@Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string, @Res() res: FileResponse): Promise<void> {
    const { doc, data } = await this.registration.document(id, docId);
    // Only the three sniffed types are ever stored; shown inline in the console's viewer.
    res.setHeader('Content-Type', doc.mimeType);
    const ascii = doc.filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
    res.setHeader('Content-Disposition', `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.end(data);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveApplicationDto): Promise<TeacherApplicationDto> {
    return this.registration.approveApplication(actor, id, dto.courseMoodleIds ?? []);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectApplicationDto): Promise<TeacherApplicationDto> {
    return this.registration.rejectApplication(actor, id, dto.reason);
  }
}

