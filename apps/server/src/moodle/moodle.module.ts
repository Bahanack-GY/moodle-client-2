import { Global, Module } from '@nestjs/common';
import { MoodleClient } from '@mc/moodle';
import { APP_CONFIG } from '../config/app-config.module.ts';
import type { AppConfig } from '../config/configuration.ts';
import { TokenCipher } from '../crypto/token-cipher.ts';
import { MoodleGateway } from './moodle-gateway.service.ts';

@Global()
@Module({
  providers: [
    {
      provide: MoodleClient,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => new MoodleClient({ baseUrl: c.moodleUrl, service: c.moodleService }),
    },
    {
      provide: TokenCipher,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => new TokenCipher(c.tokenEncKey),
    },
    MoodleGateway,
  ],
  exports: [MoodleClient, TokenCipher, MoodleGateway],
})
export class MoodleModule {}
