import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CurrentUser, Public } from '@mc/core';
import type { AuthUser, DeviceRegisterRequest, DeviceRegisterResponse, DeviceTokenExchangeRequest, LoginResponse } from '@mc/types';
import { DevicesService } from './devices.service.ts';

class RegisterDeviceDto implements DeviceRegisterRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;
}

class ExchangeDto implements DeviceTokenExchangeRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  deviceToken!: string;
}

@Controller('auth/devices')
@UseGuards(ThrottlerGuard)
export class DevicesController {
  constructor(@Inject(DevicesService) private readonly devices: DevicesService) {}

  @Post()
  register(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceDto): Promise<DeviceRegisterResponse> {
    return this.devices.register(user, dto.name);
  }

  /** Public: the device token IS the credential. Rate-limited per IP. */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('token')
  @HttpCode(200)
  exchange(@Body() dto: ExchangeDto): Promise<LoginResponse> {
    return this.devices.exchange(dto.deviceToken);
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.devices.list(user);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.devices.revoke(user, id);
  }
}
