import { Module } from '@nestjs/common';
import { CallsController, ChatFilesController } from './calls.controller.ts';
import { CallsService } from './calls.service.ts';

/** Audio/video calls and files shared in conversations (ADR-010). RealtimeService is global. */
@Module({
  controllers: [CallsController, ChatFilesController],
  providers: [CallsService],
})
export class CallsModule {}
