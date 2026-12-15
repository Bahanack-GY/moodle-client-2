import { Module, type DynamicModule, type Type } from '@nestjs/common';
import {
  AssignmentsController,
  ChatController,
  EventsController,
  FilesController,
  GradesController,
  GradingController,
  QuizAttemptsController,
  QuizzesController,
} from './domain.controllers.ts';
import {
  ASSIGNMENTS_PORT,
  CHAT_PORT,
  EVENTS_PORT,
  FILES_PORT,
  GRADES_PORT,
  GRADING_PORT,
  QUIZZES_PORT,
  type QuizzesPort,
  type AssignmentsPort,
  type ChatPort,
  type EventsPort,
  type FilesPort,
  type GradesPort,
  type GradingPort,
} from './domain.ports.ts';

export interface DomainModuleOptions {
  assignments: Type<AssignmentsPort>;
  grades: Type<GradesPort>;
  grading: Type<GradingPort>;
  quizzes: Type<QuizzesPort>;
  events: Type<EventsPort>;
  chat: Type<ChatPort>;
  files: Type<FilesPort>;
  /** Extra providers the tier's implementations depend on. */
  providers?: DynamicModule['providers'];
  imports?: DynamicModule['imports'];
}

/** Shared domain routes (assignments, grading, grades, events, chat, files), bound to a tier's implementations. */
@Module({})
export class DomainModule {
  static forRoot(o: DomainModuleOptions): DynamicModule {
    return {
      module: DomainModule,
      imports: o.imports ?? [],
      controllers: [AssignmentsController, GradingController, GradesController, EventsController, ChatController, FilesController, QuizzesController, QuizAttemptsController],
      providers: [
        ...(o.providers ?? []),
        { provide: ASSIGNMENTS_PORT, useClass: o.assignments },
        { provide: GRADES_PORT, useClass: o.grades },
        { provide: GRADING_PORT, useClass: o.grading },
        { provide: QUIZZES_PORT, useClass: o.quizzes },
        { provide: EVENTS_PORT, useClass: o.events },
        { provide: CHAT_PORT, useClass: o.chat },
        { provide: FILES_PORT, useClass: o.files },
      ],
    };
  }
}
