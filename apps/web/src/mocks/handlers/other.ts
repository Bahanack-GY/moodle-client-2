import {
  ApiErrorCode,
  UserRole,
  dmConversationKey,
  type CalendarEventInput,
  type ChatContactDto,
  type ChatMessageDto,
  type SendChatMessageRequest,
} from '@mc/types';
import { db } from '../db.ts';
import { error, HttpResponse, isLocalTier, jsonBody, route, type MockRoute } from '../http.ts';
import type { GradebookOverviewDto } from '@mc/types';
import type { CalendarEventView, ConversationView } from '../../api/types.ts';
import { CLASSMATES, OTHERS, nameOf, rel } from '../data/seed.ts';
import { courseIdsFor } from './courses.ts';
import { mockQuizzesOfCourse } from './quizzes.ts';

// ---------------------------------------------------------------------------
// Grades
// ---------------------------------------------------------------------------
export const gradeRoutes: MockRoute[] = [
  route('grades', 'get', '/grades', ({ request, user }) => {
    const courseId = new URL(request.url).searchParams.get('courseId');
    if (user.role === UserRole.TEACHER) return HttpResponse.json([]);
    const ids = courseIdsFor(user);
    return HttpResponse.json(db.grades.filter((g) => ids.has(g.courseId) && (!courseId || g.courseId === courseId)));
  }),

  // Teacher grid (students × items), read-only in Phase 2.
  route<{ courseId: string }>('grades', 'get', '/grades/:courseId/overview', ({ params, user }) => {
    if (user.role !== UserRole.TEACHER) return error(403, ApiErrorCode.FORBIDDEN, 'Teachers only');
    const course = db.courses.find((c) => c.id === params.courseId);
    if (!course || !courseIdsFor(user).has(course.id)) return error(404, 'NOT_FOUND', 'Course not found');
    const assignments = db.assignments.filter((a) => a.courseId === course.id);
    const items = [
      ...assignments.map((a) => ({ id: `gi-${a.id}`, name: a.name, max: a.maxGrade, assignmentId: a.id })),
      ...mockQuizzesOfCourse(course.id).map((q) => ({ id: `gi-${q.id}`, name: q.name, max: q.maxGrade, assignmentId: null })),
      { id: 'gi-partiel', name: 'Partiel', max: 20, assignmentId: null },
    ];
    const students = CLASSMATES.map((name, i) => {
      const grades: Record<string, number | null> = {};
      items.forEach((it, j) => {
        grades[it.id] = (i + j) % 4 === 3 ? null : Math.round((9 + ((i * 7 + j * 3) % 10) + (j % 2) * 0.5) * 2) / 2;
      });
      const vals = Object.values(grades).filter((v): v is number => v != null);
      return {
        id: `stu-${i}`, name, group: i % 2 ? 'Groupe B' : 'Groupe A', grades,
        total: vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null,
      };
    });
    const out: GradebookOverviewDto = { courseId: course.id, courseTitle: course.title, items, students };
    return HttpResponse.json(out);
  }),
];

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
function validEvent(b: Partial<CalendarEventInput>): b is CalendarEventInput {
  return !!b.name?.trim() && !!b.timeStart && !Number.isNaN(Date.parse(b.timeStart)) && typeof b.timeDuration === 'number' && b.timeDuration >= 0;
}

export const calendarRoutes: MockRoute[] = [
  route('calendar', 'get', '/events', ({ request, user }) => {
    const sp = new URL(request.url).searchParams;
    const from = Date.parse(sp.get('from') ?? '') || -Infinity;
    const to = Date.parse(sp.get('to') ?? '') || Infinity;
    const ids = courseIdsFor(user);
    return HttpResponse.json(
      db.events.filter((e) => {
        const t = Date.parse(e.timeStart);
        return t >= from && t < to && (!e.courseId || ids.has(e.courseId));
      }),
    );
  }),

  route('calendar', 'post', '/events', async ({ request }) => {
    const b = await jsonBody<CalendarEventInput>(request);
    if (!validEvent(b)) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid event', ['name', 'timeStart']);
    const ev: CalendarEventView = {
      id: `ev-new-${Date.now()}`, name: b.name.trim(), description: b.description ?? null, eventType: 'user',
      timeStart: b.timeStart, timeDuration: b.timeDuration, courseId: null, editable: true,
      sync: isLocalTier(request) ? 'pending' : 'synced', courseShortName: null, assignmentId: null,
    };
    db.events.push(ev);
    return HttpResponse.json(ev, { status: 201 });
  }),

  route<{ id: string }>('calendar', 'put', '/events/:id', async ({ params, request }) => {
    const ev = db.events.find((e) => e.id === params.id);
    if (!ev) return error(404, 'NOT_FOUND', 'Event not found');
    if (!ev.editable) return error(403, ApiErrorCode.FORBIDDEN, 'Only personal events can be edited');
    const b = await jsonBody<CalendarEventInput>(request);
    if (!validEvent(b)) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Invalid event', ['name', 'timeStart']);
    Object.assign(ev, { name: b.name.trim(), description: b.description ?? null, timeStart: b.timeStart, timeDuration: b.timeDuration, sync: isLocalTier(request) ? 'pending' : 'synced' });
    return HttpResponse.json(ev);
  }),

  route<{ id: string }>('calendar', 'delete', '/events/:id', ({ params }) => {
    const ev = db.events.find((e) => e.id === params.id);
    if (!ev) return error(404, 'NOT_FOUND', 'Event not found');
    if (!ev.editable) return error(403, ApiErrorCode.FORBIDDEN, 'Only personal events can be deleted');
    db.events = db.events.filter((e) => e.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
];

// ---------------------------------------------------------------------------
// Chat (direct messages). No realtime in Phase 2: a new message is "pending"
// ("En attente"). Desktop: until the next sync. Web: central delivers it a
// few seconds later (simulated lazily on the next read).
// ---------------------------------------------------------------------------
const deliverAt = new Map<string, number>();
/** Last time the user opened each conversation (unread counts). */
const readAt = new Map<string, number>();
const DEFAULT_READ = () => Date.parse(rel(-1, 12, 0));

function settle() {
  const now = Date.now();
  for (const [id, t] of deliverAt) {
    if (now >= t) {
      const m = db.messages.find((x) => x.id === id);
      if (m && m.sync === 'pending') m.sync = 'synced';
      deliverAt.delete(id);
    }
  }
}

/** Course short names per seeded person (fictional). */
const CONTACT_COURSES: Record<number, string[]> = { 12: ['INF 341', 'INF 342'], 31: ['INF 341', 'INF 342', 'INF 343'], 32: ['INF 341', 'INF 342'] };

export const chatRoutes: MockRoute[] = [
  route('chat', 'get', '/chat/contacts', ({ user }) => {
    const me = user.moodleUserId;
    const people = [
      ...db.users.filter((u) => u.role === UserRole.STUDENT || u.role === UserRole.TEACHER).map((u) => ({ id: u.moodleUserId, name: u.name, teacher: u.role === UserRole.TEACHER })),
      ...OTHERS.map((o) => ({ id: o.moodleUserId, name: o.name, teacher: false })),
      { id: 13, name: 'Hélène Nkoulou', teacher: true },
    ];
    const out: ChatContactDto[] = people
      .filter((p) => p.id !== me)
      .map((p) => ({
        moodleUserId: p.id, name: p.name, isTeacher: p.teacher,
        courses: CONTACT_COURSES[p.id] ?? (p.id === 13 ? ['INF 343'] : ['INF 341']),
        conversationKey: dmConversationKey(me, p.id),
      }))
      .sort((a, b) => Number(b.isTeacher) - Number(a.isTeacher) || a.name.localeCompare(b.name, 'fr'));
    return HttpResponse.json(out);
  }),
  route('chat', 'get', '/chat/conversations', ({ user }) => {
    settle();
    const me = user.moodleUserId;
    const byKey = new Map<string, ChatMessageDto[]>();
    for (const m of db.messages) {
      if (m.senderMoodleUserId !== me && m.recipientMoodleUserId !== me) continue;
      byKey.set(m.conversationKey, [...(byKey.get(m.conversationKey) ?? []), m]);
    }
    const out: ConversationView[] = [...byKey.entries()].map(([key, list]) => {
      const sorted = [...list].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
      const last = sorted[sorted.length - 1]!;
      const other = last.senderMoodleUserId === me ? last.recipientMoodleUserId : last.senderMoodleUserId;
      const read = readAt.get(`${me}:${key}`) ?? DEFAULT_READ();
      return {
        key, otherMoodleUserId: other, otherName: nameOf(other), lastMessage: last,
        unreadCount: sorted.filter((m) => m.senderMoodleUserId !== me && Date.parse(m.sentAt) > read).length,
      };
    });
    out.sort((a, b) => (b.lastMessage?.sentAt ?? '').localeCompare(a.lastMessage?.sentAt ?? ''));
    return HttpResponse.json(out);
  }),

  route<{ key: string }>('chat', 'get', '/chat/conversations/:key/messages', ({ params, user }) => {
    settle();
    const key = decodeURIComponent(params.key);
    const me = user.moodleUserId;
    const [, a, b] = key.split(':').map(Number);
    if (a !== me && b !== me) return error(403, ApiErrorCode.FORBIDDEN, 'Not a participant');
    readAt.set(`${me}:${key}`, Date.now());
    return HttpResponse.json(
      db.messages.filter((m) => m.conversationKey === key).sort((x, y) => x.sentAt.localeCompare(y.sentAt)),
    );
  }),

  route('chat', 'post', '/chat/messages', async ({ request, user }) => {
    const b = await jsonBody<SendChatMessageRequest>(request);
    if (!b.body?.trim() || typeof b.recipientMoodleUserId !== 'number') {
      return error(400, ApiErrorCode.VALIDATION_FAILED, 'body and recipientMoodleUserId are required', ['body']);
    }
    const m: ChatMessageDto = {
      id: `m-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      conversationKey: dmConversationKey(user.moodleUserId, b.recipientMoodleUserId),
      senderMoodleUserId: user.moodleUserId,
      recipientMoodleUserId: b.recipientMoodleUserId,
      body: b.body.trim(),
      sentAt: new Date().toISOString(),
      sync: 'pending',
    };
    db.messages.push(m);
    if (!isLocalTier(request)) deliverAt.set(m.id, Date.now() + 4000);
    return HttpResponse.json(m, { status: 201 });
  }),
];

export function resetChatState() {
  deliverAt.clear();
  readAt.clear();
}
