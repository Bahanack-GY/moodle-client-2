/**
 * In-memory mock database. Mutations (drafts, submissions, grades, messages,
 * downloads, events, profiles) persist for the page session so flows work end
 * to end. `resetDb()` restores the seed (tests call it between cases).
 */
import type { ChatMessageDto, ConflictNoteDto, GradeDto, GradingItemDto, LocalProfileDto, MediaFileDto, SyncPhase } from '@mc/types';
import type { AssignmentView, CalendarEventView, CourseDetail } from '../api/types.ts';
import {
  PROFILES,
  USERS,
  type MockUser,
  minutesAgo,
  seedAssignments,
  seedConflicts,
  seedCourses,
  seedEvents,
  seedFiles,
  seedGrades,
  seedMessages,
  seedGradingQueue,
} from './data/seed.ts';

export interface MockDb {
  users: MockUser[];
  profiles: LocalProfileDto[];
  courses: CourseDetail[];
  files: MediaFileDto[];
  assignments: AssignmentView[];
  grading: GradingItemDto[];
  grades: GradeDto[];
  events: CalendarEventView[];
  messages: ChatMessageDto[];
  conflicts: ConflictNoteDto[];
  sync: { lastSyncedAt: string | null; syncingUntil: number | null; total: number };
}

function build(): MockDb {
  const courses = seedCourses();
  const assignments = seedAssignments();
  return {
    users: USERS.map((u) => ({ ...u })),
    profiles: PROFILES.map((p) => ({ ...p })),
    courses,
    files: seedFiles(courses),
    assignments,
    grading: seedGradingQueue(assignments),
    grades: seedGrades(),
    events: seedEvents(assignments),
    messages: seedMessages(),
    conflicts: seedConflicts(),
    sync: { lastSyncedAt: minutesAgo(12), syncingUntil: null, total: 0 },
  };
}

export let db: MockDb = build();

export function resetDb() {
  db = build();
  scenario = {};
}

// ---------------------------------------------------------------------------
// Dev/test scenario overrides. In the browser: `?mock-sync=offline|pending|
// syncing|synced|error|reauth|auto`, `?mock-empty=1`, `?mock-fail=CODE`,
// `?mock-latency=ms`, remembered for the tab (sessionStorage).
// ---------------------------------------------------------------------------
export interface Scenario {
  syncPhase?: SyncPhase;
  empty?: boolean;
  /** Make every data endpoint fail with this code (error-state screenshots). */
  failWith?: string;
  /** Artificial latency, ms. */
  latency?: number;
}
export let scenario: Scenario = {};

export function setScenario(s: Scenario) {
  scenario = { ...scenario, ...s };
}

export function loadScenarioFromUrl() {
  if (typeof window === 'undefined') return;
  const KEY = 'mc:mock-scenario';
  try {
    const params = new URLSearchParams(window.location.search);
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Scenario;
    const phase = params.get('mock-sync');
    if (phase) stored.syncPhase = phase === 'auto' ? undefined : (phase as SyncPhase);
    if (params.has('mock-empty')) stored.empty = params.get('mock-empty') === '1';
    if (params.has('mock-fail')) stored.failWith = params.get('mock-fail') || undefined;
    if (params.has('mock-latency')) stored.latency = Number(params.get('mock-latency')) || undefined;
    sessionStorage.setItem(KEY, JSON.stringify(stored));
    scenario = stored;
  } catch {
    /* ignore */
  }
}

/** Items written locally and not yet pushed (what the desktop outbox holds). */
export function pendingItems(moodleUserId: number | null) {
  const assignments = db.assignments.filter((a) => a.submission?.sync === 'pending').length;
  const messages = db.messages.filter((m) => m.sync === 'pending' && (moodleUserId === null || m.senderMoodleUserId === moodleUserId)).length;
  const events = db.events.filter((e) => e.sync === 'pending').length;
  const grades = db.grading.filter((g) => g.sync === 'pending').length;
  return { assignments, messages, events, grades, total: assignments + messages + events + grades };
}

/** Push everything pending (what a successful sync does). */
export function flushPending() {
  for (const a of db.assignments) if (a.submission?.sync === 'pending') a.submission.sync = 'synced';
  for (const m of db.messages) if (m.sync === 'pending') m.sync = 'synced';
  for (const e of db.events) if (e.sync === 'pending') e.sync = 'synced';
  for (const g of db.grading) if (g.sync === 'pending') g.sync = 'synced';
  for (const a of db.assignments) for (const f of a.submission?.files ?? []) f.pending = false;
  db.sync.lastSyncedAt = new Date().toISOString();
  for (const c of db.courses) c.lastSyncedAt = db.sync.lastSyncedAt;
}
