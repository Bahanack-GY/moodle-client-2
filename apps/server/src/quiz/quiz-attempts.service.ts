import { Inject, Injectable } from '@nestjs/common';
import { MoodleApiError, type MoodleClient } from '@mc/moodle';
import type { AuthUser, QuizAnswerDto, QuizQuestionPageDto, SyncChange, SyncPushResult } from '@mc/types';
import type { QuizAttempt } from '@mc/db/central';
import { causeOf } from '../common/api-error.ts';
import { MoodleGateway } from '../moodle/moodle-gateway.service.ts';
import { PrismaService } from '../prisma/prisma.service.ts';
import { toRecord, versionOf } from '../sync/sync-records.ts';

/** Stored page: what clients see + the sequencecheck Moodle needs back. */
export interface StoredPage extends QuizQuestionPageDto {
  sequencecheck: number;
}

/** Only real question fields of THIS attempt may be submitted (q<uniqueId>:<slot>_...). */
export function filterAnswers(uniqueId: number, answers: unknown): QuizAnswerDto[] {
  if (!Array.isArray(answers)) return [];
  const prefix = new RegExp(`^q${uniqueId}:\\d+_[\\w:-]*$`);
  return answers
    .filter((a): a is QuizAnswerDto => !!a && typeof a.name === 'string' && typeof a.value === 'string')
    .filter((a) => prefix.test(a.name) && !a.name.endsWith(':sequencecheck') && a.value.length <= 20_000)
    .slice(0, 500);
}

/**
 * Offline quiz attempts (ADR-006), ported from the Moodle app's logic:
 *  - prepare (online): start or resume the attempt and download every page;
 *  - submit (at sync): answers + each slot's sequencecheck -> process_attempt;
 *    an out-of-sequence slot means it changed elsewhere: the server copy wins
 *    for the pages, the student is told and re-answers (S12).
 */
@Injectable()
export class QuizAttemptsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MoodleGateway) private readonly moodle: MoodleGateway,
  ) {}

  /** Start (or resume) an attempt and download all its pages. Online only. */
  async prepare(user: AuthUser, quizId: string): Promise<QuizAttempt | null> {
    const quiz = await this.prisma.quiz.findFirst({ where: { id: quizId, userId: user.id } });
    if (!quiz?.serverId) return null;
    return this.moodle.run(user.id, async (s) => {
      let attempt: { id: number; uniqueid: number; state: string };
      try {
        attempt = (await s.client.startQuizAttempt(s.token, quiz.serverId!)).data.attempt;
      } catch (err) {
        if (!(err instanceof MoodleApiError) || err.errorcode !== 'attemptstillinprogress') throw err;
        const unfinished = (await s.client.getUserQuizAttempts(s.token, quiz.serverId!, 'unfinished')).data.attempts[0];
        if (!unfinished) throw err;
        attempt = unfinished; // the Moodle app does the same: resume the open attempt
      }
      const pages = await this.fetchPages(s.client, s.token, attempt.id);
      const existing = await this.prisma.quizAttempt.findFirst({ where: { userId: user.id, serverId: attempt.id } });
      const data = { quizId, uniqueId: attempt.uniqueid, state: attempt.state, pages: JSON.stringify(pages), syncStatus: 'SYNCED' as const, lastSyncedAt: new Date() };
      return existing
        ? this.prisma.quizAttempt.update({ where: { id: existing.id }, data })
        : this.prisma.quizAttempt.create({ data: { userId: user.id, serverId: attempt.id, ...data } });
    });
  }

  /** Push handler for 'quiz_attempt' (client-owned). */
  async submit(user: AuthUser, c: SyncChange, onMoodle: <T>(fn: (s: { client: MoodleClient; token: string }) => Promise<T>) => Promise<T>): Promise<SyncPushResult> {
    const base = { entity: c.entity, id: c.id };
    const row = await this.prisma.quizAttempt.findFirst({ where: { id: c.id, userId: user.id }, include: { quiz: true } });
    if (!row?.serverId || !row.quiz.serverId) return { ...base, status: 'rejected', message: 'Unknown quiz attempt' };
    const d = c.data ?? {};
    const answers = filterAnswers(row.uniqueId, d.answers);
    const finish = d.finish === true;

    if (row.state !== 'inprogress') {
      // Already finished in Moodle (e.g. replay after a cut, S7): nothing more to send.
      return { ...base, status: 'applied', version: versionOf(row) };
    }

    const pages = JSON.parse(row.pages) as StoredPage[];
    const data = [
      ...pages.map((p) => ({ name: `q${row.uniqueId}:${p.slot}_:sequencecheck`, value: String(p.sequencecheck) })),
      ...answers,
    ];
    try {
      const res = await onMoodle((s) => s.client.processQuizAttempt(s.token, row.serverId!, data, finish));
      let sumGrades: number | null = null;
      let freshPages = pages;
      if (res.data.state === 'finished') {
        const done = (await onMoodle((s) => s.client.getUserQuizAttempts(s.token, row.quiz.serverId!, 'finished'))).data.attempts;
        sumGrades = done.find((a) => a.id === row.serverId)?.sumgrades ?? null;
      } else {
        // Each save advances Moodle's sequence numbers: refresh them for the next save.
        freshPages = await onMoodle((s) => this.fetchPages(s.client, s.token, row.serverId!));
      }
      const updated = await this.prisma.quizAttempt.update({
        where: { id: row.id },
        data: {
          answers: JSON.stringify(answers), finishRequested: finish, state: res.data.state, sumGrades,
          pages: JSON.stringify(freshPages), syncStatus: 'SYNCED', lastSyncedAt: new Date(),
        },
      });
      return { ...base, status: 'applied', version: versionOf(updated) };
    } catch (thrown) {
      const err = causeOf(thrown); // the gateway translates Moodle errors; inspect the original
      if (err instanceof MoodleApiError && /sequence/i.test(`${err.errorcode} ${err.message}`)) {
        // A question changed elsewhere since the pages were downloaded: server copy wins, answers must be redone.
        const freshPages = await onMoodle((s) => this.fetchPages(s.client, s.token, row.serverId!));
        const updated = await this.prisma.quizAttempt.update({
          where: { id: row.id },
          data: { pages: JSON.stringify(freshPages), answers: '[]', finishRequested: false, syncStatus: 'SYNCED' },
        });
        return {
          ...base, status: 'conflict', serverCopy: toRecord.quiz_attempt(updated),
          message: 'Ce quiz a été modifié ailleurs pendant que vous étiez hors ligne : vérifiez vos réponses et renvoyez-les.',
        };
      }
      if (err instanceof MoodleApiError) return { ...base, status: 'rejected', message: err.message };
      throw thrown;
    }
  }

  private async fetchPages(client: MoodleClient, token: string, attemptId: number): Promise<StoredPage[]> {
    const pages: StoredPage[] = [];
    for (let page = 0, guard = 0; page !== -1 && guard < 200; guard++) {
      const { data } = await client.getQuizAttemptPage(token, attemptId, page);
      for (const q of data.questions) {
        pages.push({
          // Moodle sends `number` as a number; the contract says string.
          page: q.page, slot: q.slot, number: String(q.number ?? q.slot), type: q.type, html: q.html,
          maxMark: q.maxmark ?? 1, sequencecheck: q.sequencecheck,
        });
      }
      page = data.nextpage;
    }
    return pages;
  }
}
