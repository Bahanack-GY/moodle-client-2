import { Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';
import type { AuthUser, CourseDetailDto, CourseDto, CourseParticipantDto } from '@mc/types';
import { CurrentUser } from '../auth/decorators.ts';
import { COURSES_REPOSITORY, type CoursesRepository } from './courses.repository.ts';

@Controller('courses')
export class CoursesController {
  constructor(@Inject(COURSES_REPOSITORY) private readonly repo: CoursesRepository) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<CourseDto[]> {
    return this.repo.listCourses(user);
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<CourseDetailDto> {
    const course = await this.repo.getCourse(user, id);
    // Same 404 for "doesn't exist" and "not yours": don't reveal other users' ids.
    if (!course) throw new NotFoundException('Course not found');
    return course;
  }

  /** Who is in the course (teachers, students). Works offline on the desktop. */
  @Get(':id/participants')
  async participants(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<CourseParticipantDto[]> {
    const people = await this.repo.listParticipants(user, id);
    if (!people) throw new NotFoundException('Course not found');
    return people;
  }
}
