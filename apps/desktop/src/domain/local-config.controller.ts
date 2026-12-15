import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '@mc/core';
import type { PublicConfigDto } from '@mc/types';
import { CentralClient } from '../central/central-client.ts';
import { Databases } from '../db/databases.service.ts';

const CACHE_KEY = 'public_config';
const DEFAULTS: PublicConfigDto = { announcement: null, autoSyncIntervalSec: 300 };

/**
 * GET /config/public on the desktop: the central value when reachable (e.g. the
 * Superadmin's announcement banner), otherwise the last one seen, so the banner
 * also shows offline. Public, like on central: the login page shows it.
 */
@Controller('config')
export class LocalConfigController {
  constructor(
    @Inject(CentralClient) private readonly central: CentralClient,
    @Inject(Databases) private readonly dbs: Databases,
  ) {}

  @Public()
  @Get('public')
  async publicConfig(): Promise<PublicConfigDto> {
    try {
      const fresh = await this.central.publicConfig();
      const value: PublicConfigDto = {
        announcement: fresh.announcement ?? null,
        autoSyncIntervalSec: fresh.autoSyncIntervalSec ?? DEFAULTS.autoSyncIntervalSec,
        // Sign-up forms (ADR-013) are relayed to central, so central's switches apply.
        ...(fresh.registration ? { registration: fresh.registration } : {}),
      };
      await this.dbs.master.setting.upsert({
        where: { key: CACHE_KEY },
        create: { key: CACHE_KEY, value: JSON.stringify(value) },
        update: { value: JSON.stringify(value) },
      });
      return value;
    } catch {
      const cached = await this.dbs.master.setting.findUnique({ where: { key: CACHE_KEY } });
      if (!cached) return DEFAULTS;
      try {
        return { ...DEFAULTS, ...(JSON.parse(cached.value) as Partial<PublicConfigDto>) };
      } catch {
        return DEFAULTS;
      }
    }
  }
}
