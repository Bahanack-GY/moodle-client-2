import { Global, Module } from '@nestjs/common';
import { QuizAttemptsService } from './quiz-attempts.service.ts';

/** Global: SyncPushService (instantiated in two module scopes) needs it. */
@Global()
@Module({ providers: [QuizAttemptsService], exports: [QuizAttemptsService] })
export class QuizModule {}
