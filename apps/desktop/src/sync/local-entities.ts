import { Prisma } from '@mc/db/local-user';
import type { PullEntity } from '@mc/types';

/**
 * How each pulled entity maps onto the local-user schema. `model` is the
 * Prisma delegate name; `dates` are ISO strings on the wire that must become
 * Date objects; `bookkeeping` = the table has syncStatus/version/lastSyncedAt.
 * Order matters: parents before children (foreign keys).
 */
export interface LocalEntityConfig {
  model: string;
  dates: string[];
  bookkeeping: boolean;
  hasVersion: boolean;
  /** Field that identifies the same real-world row if the central id changed. */
  naturalKey?: string[];
}

export const PULL_ORDER: PullEntity[] = [
  'course',
  'section',
  'module',
  'file',
  'participant',
  'assignment',
  'assignment_submission',
  'quiz',
  'quiz_attempt',
  'grade',
  'calendar_event',
  'chat_message',
];

export const LOCAL_ENTITIES: Record<PullEntity, LocalEntityConfig> = {
  course: { model: 'course', dates: ['startDate', 'endDate'], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  section: { model: 'section', dates: [], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  module: { model: 'module', dates: [], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  file: { model: 'localFile', dates: [], bookkeeping: false, hasVersion: true },
  participant: { model: 'courseParticipant', dates: [], bookkeeping: false, hasVersion: false, naturalKey: ['courseId', 'moodleUserId'] },
  assignment: { model: 'assignment', dates: ['allowSubmissionsFromDate', 'dueDate', 'cutoffDate'], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  assignment_submission: { model: 'assignmentSubmission', dates: ['gradedAt'], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  grade: { model: 'grade', dates: [], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  calendar_event: { model: 'calendarEvent', dates: ['timeStart'], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  chat_message: { model: 'chatMessage', dates: ['sentAt'], bookkeeping: true, hasVersion: true },
  quiz: { model: 'quiz', dates: ['timeClose'], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
  quiz_attempt: { model: 'quizAttempt', dates: [], bookkeeping: true, hasVersion: true, naturalKey: ['serverId'] },
};

/** Columns of each local model, from the generated client (e.g. Prisma.ChatMessageScalarFieldEnum). */
const COLUMNS = new Map<string, Set<string>>(
  Object.values(LOCAL_ENTITIES).map(({ model }) => {
    const fieldEnum = (Prisma as unknown as Record<string, Record<string, string>>)[`${model[0]!.toUpperCase()}${model.slice(1)}ScalarFieldEnum`];
    if (!fieldEnum) throw new Error(`local-user client has no model "${model}"`);
    return [model, new Set(Object.values(fieldEnum))];
  }),
);

/**
 * Wire data -> Prisma field values for one entity. Fields this version does not
 * have are dropped: an installed app must keep syncing when a newer central
 * server adds fields to a record.
 */
export function toLocalFields(entity: PullEntity, data: Record<string, unknown>): Record<string, unknown> {
  const cfg = LOCAL_ENTITIES[entity];
  const columns = COLUMNS.get(cfg.model)!;
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(data).filter(([k]) => columns.has(k)));
  for (const f of cfg.dates) {
    const v = out[f];
    out[f] = typeof v === 'string' ? new Date(v) : v ?? null;
  }
  return out;
}
