import { ConflictException, HttpException, Inject, Injectable } from '@nestjs/common';
import type { QuizzesPort } from '@mc/core';
import { ApiErrorCode, type AuthUser, type QuizAttemptDto, type QuizDto, type QuizQuestionPageDto, type SaveQuizAnswersRequest } from '@mc/types';
import { CentralApiError, CentralClient, CentralUnreachableError } from '../central/central-client.ts';
import { Databases, type UserClient } from '../db/databases.service.ts';
import { queueChange } from '../sync/outbox.ts';
import { SyncEngine } from '../sync/sync-engine.service.ts';

type AttemptRow = { id: string; quizId: string; state: string; pages: string; answers: string; finishRequested: boolean; sumGrades: number | null; syncStatus: string };

function attemptDto(a: AttemptRow, quiz: { sumGrades: number; maxGrade: number }): QuizAttemptDto {
  // Pulled pages may carry Moodle's sequencecheck; the UI never needs it.
  const pages = (JSON.parse(a.pages) as (QuizQuestionPageDto & { sequencecheck?: number })[]).map(({ sequencecheck: _s, ...p }) => ({ ...p, number: String(p.number) }));
  const grade = a.sumGrades !== null && quiz.sumGrades > 0 ? Math.round((a.sumGrades / quiz.sumGrades) * quiz.maxGrade * 100) / 100 : null;
  return {
    id: a.id, quizId: a.quizId, state: a.state, pages, answers: JSON.parse(a.answers), finishRequested: a.finishRequested, grade,
    sync: a.syncStatus === 'PENDING_PUSH' ? 'pending' : a.syncStatus === 'CONFLICT' ? 'conflict' : 'synced',
  };
}

/**
 * Desktop quizzes (ADR-006): preparing an attempt needs the network once
 * (through central); answering and finishing work offline and are submitted
 * at the next sync.
 */
@Injectable()
export class LocalQuizzes implements QuizzesPort {
  constructor(
    @Inject(Databases) private readonly dbs: Databases,
    @Inject(SyncEngine) private readonly sync: SyncEngine,
    @Inject(CentralClient) private readonly central: CentralClient,
  ) {}

  async list(user: AuthUser, courseId?: string): Promise<QuizDto[]> {
    const db = await this.dbs.forProfile(user.id);
    const quizzes = await db.quiz.findMany({ where: courseId ? { courseId } : {}, include: { attempts: { orderBy: { updatedAt: 'desc' }, take: 1 } }, orderBy: { name: 'asc' } });
    return Promise.all(quizzes.map((q) => this.dto(db, q)));
  }

  async get(user: AuthUser, id: string): Promise<QuizDto | null> {
    const db = await this.dbs.forProfile(user.id);
    const q = await db.quiz.findUnique({ where: { id }, include: { attempts: { orderBy: { updatedAt: 'desc' }, take: 1 } } });
    return q ? this.dto(db, q) : null;
  }

  async prepare(user: AuthUser, quizId: string): Promise<QuizAttemptDto | null> {
    const db = await this.dbs.forProfile(user.id);
    const quiz = await db.quiz.findUnique({ where: { id: quizId } });
    if (!quiz) return null;
    if (!quiz.allowOffline) throw new ConflictException('Ce quiz ne peut pas être fait hors ligne : faites-le depuis la version web.');
    let a: QuizAttemptDto;
    try {
      a = await this.central.prepareQuizAttempt(await this.sync.centralAccessToken(user.id), quizId);
    } catch (err) {
      if (err instanceof CentralUnreachableError) {
        throw new HttpException({ statusCode: 503, code: ApiErrorCode.CENTRAL_UNREACHABLE, message: 'Préparer un quiz nécessite une connexion, une seule fois.' }, 503);
      }
      if (err instanceof CentralApiError) throw new HttpException({ statusCode: err.status, code: err.code, message: err.message }, err.status);
      throw err;
    }
    // Keep it locally right away (the next pull confirms it with full metadata).
    const data = { quizId, state: a.state, pages: JSON.stringify(a.pages), answers: JSON.stringify(a.answers), finishRequested: a.finishRequested, syncStatus: 'SYNCED' as const };
    await db.quizAttempt.upsert({ where: { id: a.id }, create: { id: a.id, uniqueId: 0, ...data }, update: data });
    return attemptDto((await db.quizAttempt.findUniqueOrThrow({ where: { id: a.id } })), quiz);
  }

  async saveAnswers(user: AuthUser, attemptId: string, req: SaveQuizAnswersRequest): Promise<QuizAttemptDto | null> {
    const db = await this.dbs.forProfile(user.id);
    const a = await db.quizAttempt.findUnique({ where: { id: attemptId }, include: { quiz: true } });
    if (!a) return null;
    if (a.state !== 'inprogress') throw new ConflictException('Cette tentative est déjà terminée.');
    const row = await db.$transaction(async (tx) => {
      const r = await tx.quizAttempt.update({
        where: { id: attemptId },
        data: { answers: JSON.stringify(req.answers), finishRequested: req.finish, syncStatus: 'PENDING_PUSH' },
      });
      await queueChange(tx, 'quiz_attempt', attemptId, 'upsert');
      return r;
    });
    this.sync.poke();
    return attemptDto(row, a.quiz);
  }

  private async dto(db: UserClient, q: {
    id: string; courseId: string; name: string; intro: string | null; allowOffline: boolean; timeLimit: number; maxGrade: number;
    sumGrades: number; timeClose: Date | null; attempts: AttemptRow[];
  }): Promise<QuizDto> {
    const course = await db.course.findUnique({ where: { id: q.courseId }, select: { title: true } });
    const a = q.attempts[0];
    return {
      id: q.id, courseId: q.courseId, courseTitle: course?.title ?? '', name: q.name, intro: q.intro, allowOffline: q.allowOffline,
      timeLimit: q.timeLimit, maxGrade: q.maxGrade, timeClose: q.timeClose?.toISOString() ?? null,
      attempt: a ? attemptDto(a, q) : null,
    };
  }
}
