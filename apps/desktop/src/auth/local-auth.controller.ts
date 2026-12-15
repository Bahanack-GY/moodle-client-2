import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { CurrentUser, Public } from '@mc/core';
import type { AuthUser, CreateProfileRequest, LocalLoginRequest, LocalProfileDto, LoginResponse } from '@mc/types';
import { LocalAuthService } from './local-auth.service.ts';

class CreateProfileDto implements CreateProfileRequest {
  @IsString() @IsNotEmpty() @MaxLength(100) username!: string;
  @IsString() @IsNotEmpty() @MaxLength(256) password!: string;
}

class LocalLoginDto implements LocalLoginRequest {
  @IsUUID() profileId!: string;
  @IsString() @IsNotEmpty() @MaxLength(256) password!: string;
}

class ReconnectDto {
  @IsString() @IsNotEmpty() @MaxLength(256) password!: string;
}

@Controller()
@UseGuards(ThrottlerGuard)
export class LocalAuthController {
  constructor(@Inject(LocalAuthService) private readonly auth: LocalAuthService) {}

  /** Profile picker (shared device). */
  @Public()
  @Get('profiles')
  profiles(): Promise<LocalProfileDto[]> {
    return this.auth.listProfiles();
  }

  /** Add a profile: needs the network once. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('profiles')
  addProfile(@Body() dto: CreateProfileDto): Promise<LocalProfileDto> {
    return this.auth.addProfile(dto.username, dto.password);
  }

  @Delete('profiles/:id')
  @HttpCode(204)
  deleteProfile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.auth.deleteProfile(user, id);
  }

  /** Offline login. Per-profile lockout is in the service; this throttle limits hammering overall. */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('auth/login')
  @HttpCode(200)
  login(@Body() dto: LocalLoginDto): Promise<LoginResponse> {
    return this.auth.login(dto.profileId, dto.password);
  }

  @Get('auth/me')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  @Post('auth/moodle/reconnect')
  @HttpCode(200)
  reconnect(@CurrentUser() user: AuthUser, @Body() dto: ReconnectDto): Promise<AuthUser> {
    return this.auth.reconnectMoodle(user, dto.password);
  }
}
