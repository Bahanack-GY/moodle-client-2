import { Body, Controller, Get, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentUser, Public } from '@mc/core';
import type { AuthUser, LoginResponse } from '@mc/types';
import { LoginDto, ReconnectDto } from './auth.dto.ts';
import { AuthService } from './auth.service.ts';

/** Password attempts per minute per IP (default 5). Raised only for automated test runs. */
const PASSWORD_ATTEMPTS_PER_MIN = Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 5);

@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  /** Moodle username + password -> app session. Rate-limited per IP. */
  @Public()
  @Throttle({ default: { limit: PASSWORD_ATTEMPTS_PER_MIN, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto): Promise<LoginResponse> {
    return this.auth.login(dto.username, dto.password);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  /** S11: re-authenticate against Moodle after it rejected the stored token. */
  @Throttle({ default: { limit: PASSWORD_ATTEMPTS_PER_MIN, ttl: 60_000 } })
  @Post('moodle/reconnect')
  @HttpCode(200)
  reconnect(@CurrentUser() user: AuthUser, @Body() dto: ReconnectDto): Promise<AuthUser> {
    return this.auth.reconnect(user, dto.password);
  }
}
