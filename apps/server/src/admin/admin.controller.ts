import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength,
  ValidateIf,
} from 'class-validator';
import { CurrentUser, Public, Roles } from '@mc/core';
import {
  UserRole,
  type AdminCategoryDto,
  type AdminCourseDto,
  type CourseMemberDto,
  type CourseMemberRole,
  type CreateCourseRequest,
  type CreateCourseResponse,
  type EnrolMembersRequest,
  type MoodlePersonDto,
  type AdminDeviceDto,
  type AdminOverviewDto,
  type AdminUserDto,
  type AuditEntryDto,
  type AuthUser,
  type CreateMoodleUserRequest,
  type CreateMoodleUserResponse,
  type PublicConfigDto,
  type ServerConfigDto,
  type SetRoleRequest,
  type SetServerTokenRequest,
  type UpdateServerConfigRequest,
} from '@mc/types';
import { AdminService } from './admin.service.ts';

const ROLES = Object.values(UserRole);

class SetRoleDto implements SetRoleRequest {
  @ValidateIf((_o, v) => v !== null)
  @IsIn(ROLES)
  role!: UserRole | null;
}

class CreateMoodleUserDto implements CreateMoodleUserRequest {
  // Moodle usernames: lowercase letters, digits and . - _ @
  @IsString() @Matches(/^[a-z0-9._@-]{2,100}$/) username!: string;
  @IsString() @MinLength(8) @MaxLength(256) password!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) firstname!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) lastname!: string;
  @IsEmail() email!: string;
  @IsIn(ROLES) role!: UserRole;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) @Type(() => Number)
  enrolInMoodleCourseIds?: number[];
}

class CreateCourseDto implements CreateCourseRequest {
  @IsString() @IsNotEmpty() @MaxLength(254) fullname!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) shortname!: string;
  @IsInt() @Min(1) @Type(() => Number) categoryId!: number;
  @IsOptional() @IsISO8601() startDate?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) @Type(() => Number) teacherMoodleUserIds?: number[];
}

class EnrolMembersDto implements EnrolMembersRequest {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsInt({ each: true }) @Type(() => Number) moodleUserIds!: number[];
  @IsIn(['TEACHER', 'STUDENT']) role!: CourseMemberRole;
}

class UpdateConfigDto implements UpdateServerConfigRequest {
  @IsOptional() @IsInt() @Min(30) @Max(86_400) autoSyncIntervalSec?: number;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(500) announcement?: string | null;
  @IsOptional() @IsBoolean() studentSignupOpen?: boolean;
  @IsOptional() @IsBoolean() teacherApplicationsOpen?: boolean;
}

class SetServerTokenDto implements SetServerTokenRequest {
  @IsString() @Matches(/^[a-zA-Z0-9]{16,128}$/) token!: string;
}

class CreateOwnCourseDto implements CreateCourseRequest {
  @IsString() @IsNotEmpty() @MaxLength(254) fullname!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) shortname!: string;
  @IsInt() @Min(1) @Type(() => Number) categoryId!: number;
  @IsOptional() @IsISO8601() startDate?: string;
}

/** A teacher creates their own course and becomes its teacher (ADR-012, amended 2026-12-15). */
@Controller('teaching')
@Roles(UserRole.TEACHER)
export class TeachingController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('course-categories') categories(): Promise<AdminCategoryDto[]> { return this.admin.categories(); }

  @Post('courses')
  createCourse(@CurrentUser() actor: AuthUser, @Body() dto: CreateOwnCourseDto): Promise<CreateCourseResponse> {
    return this.admin.createOwnCourse(actor, dto);
  }
}

/** Administration console (M2). Every route requires at least ADMIN; actions require SUPERADMIN (S8). */
@Controller('admin')
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('overview') overview(@CurrentUser() actor: AuthUser): Promise<AdminOverviewDto> { return this.admin.overview(actor); }
  @Get('users') users(): Promise<AdminUserDto[]> { return this.admin.users(); }
  @Get('courses') courses(): Promise<AdminCourseDto[]> { return this.admin.courses(); }
  @Get('course-categories') categories(): Promise<AdminCategoryDto[]> { return this.admin.categories(); }
  @Get('courses/:moodleId/members')
  courseMembers(@Param('moodleId', ParseIntPipe) moodleId: number): Promise<CourseMemberDto[]> {
    return this.admin.courseMembers(moodleId);
  }
  @Get('moodle-users')
  searchPeople(@Query('q') q = ''): Promise<MoodlePersonDto[]> {
    return this.admin.searchPeople(String(q).slice(0, 100));
  }

  @Roles(UserRole.SUPERADMIN)
  @Post('courses')
  createCourse(@CurrentUser() actor: AuthUser, @Body() dto: CreateCourseDto): Promise<CreateCourseResponse> {
    return this.admin.createCourse(actor, dto);
  }

  @Roles(UserRole.SUPERADMIN)
  @Post('courses/:moodleId/members')
  enrol(@CurrentUser() actor: AuthUser, @Param('moodleId', ParseIntPipe) moodleId: number, @Body() dto: EnrolMembersDto): Promise<CourseMemberDto[]> {
    return this.admin.enrol(actor, moodleId, dto);
  }

  @Roles(UserRole.SUPERADMIN)
  @Delete('courses/:moodleId/members/:moodleUserId')
  @HttpCode(204)
  unenrol(
    @CurrentUser() actor: AuthUser,
    @Param('moodleId', ParseIntPipe) moodleId: number,
    @Param('moodleUserId', ParseIntPipe) moodleUserId: number,
  ): Promise<void> {
    return this.admin.unenrol(actor, moodleId, moodleUserId);
  }
  @Get('audit') audit(): Promise<AuditEntryDto[]> { return this.admin.audit(); }
  @Get('devices') devices(): Promise<AdminDeviceDto[]> { return this.admin.devices(); }
  @Get('config') config(): Promise<ServerConfigDto> { return this.admin.config(); }

  @Roles(UserRole.SUPERADMIN)
  @Patch('users/:id/role')
  setRole(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetRoleDto): Promise<AdminUserDto> {
    return this.admin.setRole(actor, id, dto.role);
  }

  @Roles(UserRole.SUPERADMIN)
  @Post('moodle-users')
  createMoodleUser(@CurrentUser() actor: AuthUser, @Body() dto: CreateMoodleUserDto): Promise<CreateMoodleUserResponse> {
    return this.admin.createMoodleUser(actor, dto);
  }

  @Roles(UserRole.SUPERADMIN)
  @Delete('devices/:id')
  @HttpCode(204)
  revokeDevice(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.admin.revokeDevice(actor, id);
  }

  @Roles(UserRole.SUPERADMIN)
  @Patch('config')
  updateConfig(@CurrentUser() actor: AuthUser, @Body() dto: UpdateConfigDto): Promise<ServerConfigDto> {
    return this.admin.updateConfig(actor, dto);
  }

  @Roles(UserRole.SUPERADMIN)
  @Put('config/server-token')
  setServerToken(@CurrentUser() actor: AuthUser, @Body() dto: SetServerTokenDto): Promise<ServerConfigDto> {
    return this.admin.setServerToken(actor, dto.token);
  }
}

/** Public, non-sensitive settings every client may read (announcement banner, sync interval). */
@Controller('config')
export class PublicConfigController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Public()
  @Get('public')
  get(): Promise<PublicConfigDto> {
    return this.admin.publicConfig();
  }
}
