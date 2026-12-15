import { Module, type DynamicModule } from '@nestjs/common';
import { HealthController } from './health.controller.ts';
import { TIER, type Tier } from '../tier.ts';

/**
 * The pattern every shared module follows: a static forRoot() that the host
 * app calls with its tier (and, from Phase 1, its datasource). Same code, two
 * deployments.
 */
@Module({})
export class HealthModule {
  static forRoot(tier: Tier): DynamicModule {
    return {
      module: HealthModule,
      controllers: [HealthController],
      providers: [{ provide: TIER, useValue: tier }],
    };
  }
}
