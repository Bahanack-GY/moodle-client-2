import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { CoursesController } from './courses.controller.ts';
import { COURSES_REPOSITORY, type CoursesRepository } from './courses.repository.ts';

export interface CoursesModuleOptions {
  /** The tier's implementation of the repository port. */
  repository: Type<CoursesRepository>;
  /** Modules the repository needs (e.g. the tier's Prisma module). */
  imports?: DynamicModule['imports'];
}

@Module({})
export class CoursesModule {
  static forRoot(opts: CoursesModuleOptions): DynamicModule {
    return {
      module: CoursesModule,
      imports: opts.imports ?? [],
      controllers: [CoursesController],
      providers: [{ provide: COURSES_REPOSITORY, useClass: opts.repository }],
      exports: [COURSES_REPOSITORY],
    };
  }
}
