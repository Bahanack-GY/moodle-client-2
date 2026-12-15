import { Global, Module } from '@nestjs/common';
import { validateConfig } from './configuration.ts';

/**
 * DI token for the validated AppConfig.
 *
 * Deliberately not @nestjs/config: on Windows process.env is case-insensitive,
 * so ConfigService.get('port') can silently return an unrelated PORT variable,
 * and its validate() hook writes every validated value (secrets included) back
 * into process.env. A plain validated object avoids both.
 */
export const APP_CONFIG = Symbol('MC_APP_CONFIG');

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => validateConfig(process.env) }],
  exports: [APP_CONFIG],
})
export class AppConfigModule {}
