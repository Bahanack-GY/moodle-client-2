import { dmConversationKey, type ChatContactDto, type GradebookOverviewDto } from '@mc/types';

/** Moodle role shortnames that teach (same list as @mc/moodle, which the desktop does not depend on). */
export const TEACHING_ROLES: ReadonlySet<string> = new Set(['editingteacher', 'teacher', 'manager', 'coursecreator']);

export interface GradebookInput {
  course: { id: string; title: string };
  assignments: { id: string; name: string; maxGrade: number }[];
  /** Course participants with their Moodle roles; teachers and `viewerMoodleUserId` are left out. */
  participants: { moodleUserId: number; fullname: string; roles: string[] }[];
  /** Graded submissions; later attempts overwrite earlier ones (pass them in attempt order). */
  grades: { assignmentId: string; moodleUserId: number; grade: number | null }[];
  viewerMoodleUserId: number;
}

/** Teacher gradebook, built the same way on central and on the desktop. */
export function buildGradebook(input: GradebookInput): GradebookOverviewDto {
  const items = input.assignments.map((a) => ({ id: a.id, name: a.name, max: a.maxGrade, assignmentId: a.id }));
  const maxOf = new Map(items.map((i) => [i.id, i.max]));
  const students = input.participants
    .filter((p) => p.moodleUserId !== input.viewerMoodleUserId && !p.roles.some((r) => TEACHING_ROLES.has(r)))
    .sort((a, b) => a.fullname.localeCompare(b.fullname, 'fr'))
    .map((p) => {
      const grades: Record<string, number | null> = Object.fromEntries(items.map((i) => [i.id, null]));
      for (const g of input.grades) if (g.moodleUserId === p.moodleUserId && g.assignmentId in grades) grades[g.assignmentId] = g.grade;
      const on20 = Object.entries(grades)
        .filter((e): e is [string, number] => e[1] !== null && (maxOf.get(e[0]) ?? 0) > 0)
        .map(([id, v]) => (v / maxOf.get(id)!) * 20);
      const total = on20.length ? Math.round((on20.reduce((s, v) => s + v, 0) / on20.length) * 10) / 10 : null;
      return { id: `stu-${p.moodleUserId}`, name: p.fullname, group: null, grades, total };
    });
  return { courseId: input.course.id, courseTitle: input.course.title, items, students };
}

/** Contacts from course participants: one entry per person, teachers first, then by name. */
export function buildContacts(
  viewerMoodleUserId: number,
  participants: { moodleUserId: number; fullname: string; roles: string[]; courseShortName: string }[],
): ChatContactDto[] {
  const byUser = new Map<number, ChatContactDto>();
  for (const p of participants) {
    if (p.moodleUserId === viewerMoodleUserId) continue;
    const c = byUser.get(p.moodleUserId) ?? {
      moodleUserId: p.moodleUserId, name: p.fullname, isTeacher: false, courses: [], conversationKey: dmConversationKey(viewerMoodleUserId, p.moodleUserId),
    };
    c.isTeacher ||= p.roles.some((r) => TEACHING_ROLES.has(r));
    if (!c.courses.includes(p.courseShortName)) c.courses.push(p.courseShortName);
    byUser.set(p.moodleUserId, c);
  }
  return [...byUser.values()].sort((a, b) => Number(b.isTeacher) - Number(a.isTeacher) || a.name.localeCompare(b.name, 'fr'));
}
