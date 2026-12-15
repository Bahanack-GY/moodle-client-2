import { ApiErrorCode, UserRole, type CourseImportResult, type CourseParticipantDto, type MediaFileDto } from '@mc/types';
import { db, scenario } from '../db.ts';
import { error, HttpResponse, isLocalTier, route, type MockRoute } from '../http.ts';
import { OTHERS, TEACHER_COURSE_IDS, type MockUser } from '../data/seed.ts';
import { canEditCourse } from './authoring.ts';
import { selfRegisteredCourseIds } from './registration.ts';

export function courseIdsFor(user: MockUser): Set<string> {
  if (scenario.empty) return new Set();
  // ADR-013: a student who signed up in this session only follows accepted requests.
  const own = selfRegisteredCourseIds(user);
  if (own) return new Set(db.courses.filter((c) => c.serverId != null && own.has(c.serverId)).map((c) => c.id));
  return new Set(user.role === UserRole.TEACHER ? TEACHER_COURSE_IDS : db.courses.map((c) => c.id));
}

function filesFor(user: MockUser, request: Request, courseId: string | null): MediaFileDto[] {
  const ids = courseIdsFor(user);
  const local = isLocalTier(request);
  return db.files
    .filter((f) => f.courseId && ids.has(f.courseId) && (!courseId || f.courseId === courseId))
    // Web has no device store: never "downloaded" (contract: "Web: always false").
    .map((f) => (local ? f : { ...f, downloaded: false }));
}

/** First download of this file fails, to demo the "Échec du téléchargement" state. */
const failOnce = new Set(['Ressources TP.zip']);

export const courseRoutes: MockRoute[] = [
  route('courses', 'get', '/courses', ({ user }) => {
    const ids = courseIdsFor(user);
    return HttpResponse.json(db.courses.filter((c) => ids.has(c.id)).map(({ sections: _s, ...c }) => c));
  }),

  route<{ id: string }>('courses', 'get', '/courses/:id', ({ params, user }) => {
    const c = db.courses.find((x) => x.id === params.id);
    if (!c || !courseIdsFor(user).has(c.id)) return error(404, 'NOT_FOUND', 'Course not found');
    return HttpResponse.json({ ...c, canEdit: canEditCourse(user, c.id) });
  }),

  // Course people: the course's teachers (seed names), the demo accounts and classmates.
  route<{ id: string }>('courses', 'get', '/courses/:id/participants', ({ params, user }) => {
    const c = db.courses.find((x) => x.id === params.id);
    if (!c || !courseIdsFor(user).has(c.id)) return error(404, 'NOT_FOUND', 'Course not found');
    const showEmail = canEditCourse(user, c.id);
    const people: { id: number; name: string; email: string | null; teacher: boolean }[] = [
      ...(c.teachers ?? []).map((name, i) => {
        const u = db.users.find((x) => x.name === name);
        return { id: u?.moodleUserId ?? 900 + i, name, email: u?.email ?? null, teacher: true };
      }),
      ...db.users.filter((u) => u.role === UserRole.STUDENT).map((u) => ({ id: u.moodleUserId, name: u.name, email: u.email ?? null, teacher: false })),
      ...OTHERS.map((o) => ({ id: o.moodleUserId, name: o.name, email: null, teacher: false })),
    ];
    const out: CourseParticipantDto[] = people
      .map((p) => ({ moodleUserId: p.id, name: p.name, email: showEmail ? p.email : null, role: p.teacher ? ('TEACHER' as const) : ('STUDENT' as const), isMe: p.id === user.moodleUserId }))
      .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'fr') : a.role === 'TEACHER' ? -1 : 1));
    return HttpResponse.json(out);
  }),

  route('courses', 'post', '/courses/refresh', ({ user }) => {
    if (user.moodleTokenExpired || scenario.syncPhase === 'reauth') {
      return error(401, ApiErrorCode.MOODLE_REAUTH_REQUIRED, 'Moodle token rejected');
    }
    const now = new Date().toISOString();
    for (const c of db.courses) c.lastSyncedAt = now;
    db.sync.lastSyncedAt = now;
    const ids = courseIdsFor(user);
    const courses = db.courses.filter((c) => ids.has(c.id));
    const result: CourseImportResult = {
      courses: courses.length,
      sections: courses.reduce((n, c) => n + c.sections.length, 0),
      modules: courses.reduce((n, c) => n + c.sections.reduce((m, s) => m + s.modules.length, 0), 0),
      files: db.files.filter((f) => f.courseId && ids.has(f.courseId)).length,
      removedCourses: 0,
    };
    return HttpResponse.json(result);
  }),

  // --- files ---
  route('files', 'get', '/files', ({ request, user }) => {
    const courseId = new URL(request.url).searchParams.get('courseId');
    return HttpResponse.json(filesFor(user, request, courseId));
  }),

  route<{ id: string }>('files', 'post', '/files/:id/download', async ({ params, request }) => {
    if (!isLocalTier(request)) return error(400, ApiErrorCode.VALIDATION_FAILED, 'Desktop only');
    const f = db.files.find((x) => x.id === params.id);
    if (!f) return error(404, 'NOT_FOUND', 'File not found');
    // Big files take a little longer so the progress ring is visible.
    await new Promise((r) => setTimeout(r, import.meta.env.MODE === 'test' ? 0 : Math.min(2500, 400 + (f.fileSize ?? 0) / 40_000)));
    if (failOnce.has(f.filename)) {
      failOnce.delete(f.filename);
      return error(503, ApiErrorCode.MOODLE_UNREACHABLE, 'Download failed');
    }
    f.downloaded = true;
    return HttpResponse.json(f);
  }),

  // MOCK-ONLY: not in the contract yet.
  route<{ id: string }>('files', 'delete', '/files/:id/download', ({ params }) => {
    const f = db.files.find((x) => x.id === params.id);
    if (!f) return error(404, 'NOT_FOUND', 'File not found');
    f.downloaded = false;
    return HttpResponse.json(f);
  }),

  route<{ id: string }>('files', 'get', '/files/:id/content', ({ params }) => {
    const f = db.files.find((x) => x.id === params.id);
    if (!f) return error(404, 'NOT_FOUND', 'File not found');
    if (f.mimeType?.startsWith('image/')) {
      const bg = f.courseId === 'c-gl' ? '#1F64C8' : '#5442D6';
      const label = f.filename.replace(/\.[a-z]+$/i, '');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="${bg}"/><rect x="48" y="48" width="544" height="56" rx="16" fill="#FFFFFF"/><rect x="48" y="128" width="256" height="304" rx="20" fill="#FFFFFF"/><rect x="328" y="128" width="264" height="140" rx="20" fill="#E3F5EC"/><rect x="328" y="292" width="264" height="140" rx="20" fill="#FFF1DE"/><text x="72" y="84" font-family="sans-serif" font-size="24" font-weight="700" fill="#1B1D2A">${label}</text></svg>`;
      return new HttpResponse(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
    }
    return new HttpResponse(`Contenu fictif de ${f.filename}`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }),
];
