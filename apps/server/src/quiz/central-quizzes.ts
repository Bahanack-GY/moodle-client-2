import { ConflictException, HttpException, Inject, Injectable } from '@nestjs/common';
import type { QuizzesPort } from '@mc/core';
import { ApiErrorCode, type AuthUser, type QuizAttemptDto, type QuizDto, type SaveQuizAnswersRequest } from '@mc/types';
import type { QuizAttempt } from '@mc/db/central';
import { apiError } from '../common/api-error.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { SyncPushService } from '../sync/sync-push.service.ts';
import { QuizAttemptsService, type StoredPage } from './quiz-attempts.service.ts';

/** Grade on the quiz scale from Moodle's raw sumgrades. */
export function quizGrade(sumGrades: number | null, quizSumGrades: number, maxGrade: number): number | null {
  if (sumGrades === null || quizSumGrades <= 0) return null;
  return Math.round((sumGrades / quizSumGrades) * maxGrade * 100) / 100;
}

/** Stored attempt -> client DTO (never exposes the sequencechecks). */
export function attemptDto(
  a: Pick<QuizAttempt, 'id' | 'quizId' | 'state' | 'pages' | 'answers' | 'finishRequested' | 'sumGrades' | 'syncStatus'>,
  quiz: { sumGrades: number; maxGrade: number },
): QuizAttemptDto {
  // String(number): attempts stored before the fix hold Moodle's numeric form.
  const pages = (JSON.parse(a.pages) as StoredPage[]).map(({ sequencecheck: _s, ...p }) => ({ ...p, number: String(p.number) }));
  return {
    id: a.id, quizId: a.quizId, state: a.state, pages, answers: JSON.parse(a.answers), finishRequested: a.finishRequested,
    grade: quizGrade(a.sumGrades, quiz.sumGrades, quiz.maxGrade),
    sync: a.syncStatus === 'PENDING_PUSH' ? 'pending' : a.syncStatus === 'CONFLICT' ? 'conflict' : 'synced',
  };
}

@Injectable()
export class CentralQuizzes implements QuizzesPort {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QuizAttemptsService) private readonly attempts: QuizAttemptsService,
    @Inject(SyncPushService) private readonly push: SyncPushService,
  ) {}

  async list(user: AuthUser, courseId?: string): Promise<QuizDto[]> {
    const rows = await this.prisma.quiz.findMany({
      where: { userId: user.id, ...(courseId ? { courseId } : {}) },
      include: { course: true, attempts: { orderBy: { localUpdatedAt: 'desc' }, take: 1 } },
      orderBy: { name: 'asc' },
    });
    return rows.map((q) => this.dto(q));
  }

  async get(user: AuthUser, id: string): Promise<QuizDto | null> {
    const q = await this.prisma.quiz.findFirst({
      where: { id, userId: user.id },
      include: { course: true, attempts: { orderBy: { localUpdatedAt: 'desc' }, take: 1 } },
    });
    return q ? this.dto(q) : null;
  }

  async prepare(user: AuthUser, quizId: string): Promise<QuizAttemptDto | null> {
    const quiz = await this.prisma.quiz.findFirst({ where: { id: quizId, userId: user.id } });
    if (!quiz) return null;
    const a = await this.attempts.prepare(user, quizId);
    return a ? attemptDto(a, quiz) : null;
  }

  async saveAnswers(user: AuthUser, attemptId: string, req: SaveQuizAnswersRequest): Promise<QuizAttemptDto | null> {
    const a = await this.prisma.quizAttempt.findFirst({ where: { id: attemptId, userId: user.id }, include: { quiz: true } });
    if (!a) return null;
    const { results, moodle } = await this.push.push(user, [
      { entity: 'quiz_attempt', id: attemptId, op: 'upsert', baseVersion: null, data: { answers: req.answers, finish: req.finish } },
    ]);
    const r = results[0]!;
    if (r.status === 'retry') {
      if (moodle === 'reauth') throw apiError(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle session expired: reconnect with your password');
      throw apiError(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Moodle is unreachable, try again later');
    }
    if (r.status === 'rejected') throw new ConflictException(r.message ?? 'Answers refused');
    const fresh = await this.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    if (r.status === 'conflict') throw new HttpException({ statusCode: 409, code: ApiErrorCode.CONFLICT, message: r.message }, 409);
    return attemptDto(fresh, a.quiz);
  }

  private dto(q: {
    id: string; courseId: string; name: string; intro: string | null; allowOffline: boolean; timeLimit: number; maxGrade: number;
    sumGrades: number; timeClose: Date | null; course: { title: string }; attempts: QuizAttempt[];
  }): QuizDto {
    const a = q.attempts[0];
    return {
      id: q.id, courseId: q.courseId, courseTitle: q.course.title, name: q.name, intro: q.intro, allowOffline: q.allowOffline,
      timeLimit: q.timeLimit, maxGrade: q.maxGrade, timeClose: q.timeClose?.toISOString() ?? null,
      attempt: a ? attemptDto(a, q) : null,
    };
  }
}
