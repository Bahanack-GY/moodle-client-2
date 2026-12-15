import { Controller, Get, Inject } from '@nestjs/common';
import { TIER, type Tier } from '../tier.ts';
import { Public } from '../auth/decorators.ts';

export interface HealthResponse {
  status: 'ok';
  tier: Tier;
  time: string;
}

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(TIER) private readonly tier: Tier) {}

  @Get()
  check(): HealthResponse {
    return { status: 'ok', tier: this.tier, time: new Date().toISOString() };
  }
}
