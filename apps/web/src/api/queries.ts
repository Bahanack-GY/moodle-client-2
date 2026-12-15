/**
 * React Query hooks + keys. Screens use these, never `fetch` directly.
 */
import { useQuery } from '@tanstack/react-query';
import { UserRole, type EnrolmentReviewStatus } from '@mc/types';
import { endpoints } from './endpoints.ts';
import { getCapabilities } from '../runtime.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { teacherCounts } from '../lib/domain.ts';

export const qk = {
  me: ['me'] as const,
  profiles: ['profiles'] as const,
  sync: ['sync'] as const,
  conflicts: ['sync', 'conflicts'] as const,
  courses: ['courses'] as const,
  course: (id: string) => ['courses', id] as const,
  courseParticipants: (id: string) => ['courses', id, 'participants'] as const,
  files: (courseId?: string | null) => ['files', courseId ?? 'all'] as const,
  filesAll: ['files'] as const,
  assignments: (courseId?: string | null, teacher = false) => ['assignments', 'list', courseId ?? 'all', teacher] as const,
  assignmentsAll: ['assignments'] as const,
  assignment: (id: string) => ['assignments', 'one', id] as const,
  grading: (assignmentId?: string | null) => ['grading', assignmentId ?? 'all'] as const,
  gradingAll: ['grading'] as const,
  grades: (courseId?: string | null) => ['grades', courseId ?? 'all'] as const,
  gradesAll: ['grades'] as const,
  gradebook: (courseId: string) => ['grades', 'overview', courseId] as const,
  events: (from: string, to: string) => ['events', from, to] as const,
  eventsAll: ['events'] as const,
  conversations: ['chat', 'conversations'] as const,
  contacts: ['chat', 'contacts'] as const,
  messages: (key: string) => ['chat', 'messages', key] as const,
  chatAll: ['chat'] as const,
  quizzes: (courseId?: string | null) => ['quizzes', 'list', courseId ?? 'all'] as const,
  quiz: (id: string) => ['quizzes', 'one', id] as const,
  quizzesAll: ['quizzes'] as const,
  publicConfig: ['config', 'public'] as const,
  admin: (part: string) => ['admin', part] as const,
  adminAll: ['admin'] as const,
  authoringStatus: ['authoring', 'status'] as const,
  quizEditor: (moduleId: string) => ['authoring', 'quiz', moduleId] as const,
  assignmentEditor: (moduleId: string) => ['authoring', 'assignment', moduleId] as const,
  // Self-registration (ADR-013).
  catalogue: ['registration', 'catalogue'] as const,
  myEnrolmentRequests: ['registration', 'requests', 'mine'] as const,
  enrolmentReview: (moodleCourseId?: number | null, status: EnrolmentReviewStatus = 'PENDING') =>
    ['registration', 'requests', 'review', status, moodleCourseId ?? 'all'] as const,
  /** Every review list (pending and history, any course). */
  enrolmentReviewAll: ['registration', 'requests', 'review'] as const,
  // Enrolment periods (ADR-014).
  enrolmentWindows: ['registration', 'windows'] as const,
  enrolmentWindow: (moodleCourseId: number) => ['registration', 'windows', moodleCourseId] as const,
  registrationAll: ['registration'] as const,
  teacherApplications: (status: 'PENDING' | 'DECIDED') => ['admin', 'teacher-applications', status] as const,
  teacherApplication: (id: string) => ['admin', 'teacher-applications', 'one', id] as const,
};

export const useCourses = () => useQuery({ queryKey: qk.courses, queryFn: endpoints.courses });
export const useCourse = (id: string) => useQuery({ queryKey: qk.course(id), queryFn: () => endpoints.course(id) });
export const useCourseParticipants = (id: string) =>
  useQuery({ queryKey: qk.courseParticipants(id), queryFn: () => endpoints.courseParticipants(id), staleTime: 60_000 });

/** Files (media library + per-module availability). */
export const useFiles = (courseId?: string | null) =>
  useQuery({ queryKey: qk.files(courseId), queryFn: () => endpoints.files(courseId) });

/**
 * Assignments. For teachers, each assignment also gets `counts` (to grade /
 * graded / not submitted), computed from GET /grading/queue.
 */
export function useAssignments(courseId?: string | null) {
  const { user } = useAuth();
  const teacher = user?.role === UserRole.TEACHER;
  return useQuery({
    queryKey: qk.assignments(courseId, teacher),
    queryFn: async () => {
      const list = await endpoints.assignments(courseId);
      if (!teacher) return list;
      const counts = teacherCounts(await endpoints.gradingQueue());
      return list.map((a) => ({ ...a, counts: counts.get(a.id) ?? { toGrade: 0, graded: 0, notSubmitted: 0, total: 0 } }));
    },
  });
}
export const useAssignment = (id: string) =>
  useQuery({ queryKey: qk.assignment(id), queryFn: () => endpoints.assignment(id) });
/** Teacher grading queue (all submissions of one assignment, or all). */
export const useGradingQueue = (assignmentId?: string | null) =>
  useQuery({ queryKey: qk.grading(assignmentId), queryFn: () => endpoints.gradingQueue(assignmentId) });

export const useGrades = (courseId?: string | null) =>
  useQuery({ queryKey: qk.grades(courseId), queryFn: () => endpoints.grades(courseId) });
export const useGradebook = (courseId: string | null) =>
  useQuery({
    queryKey: qk.gradebook(courseId ?? ''),
    queryFn: () => endpoints.gradebookOverview(courseId!),
    enabled: !!courseId,
  });

export const useEvents = (from: string, to: string) =>
  useQuery({ queryKey: qk.events(from, to), queryFn: () => endpoints.events(from, to) });

export const useConversations = () => useQuery({ queryKey: qk.conversations, queryFn: endpoints.conversations });
/** Contacts change rarely: cache them for 5 minutes. */
export const useContacts = (enabled = true) =>
  useQuery({ queryKey: qk.contacts, queryFn: endpoints.contacts, staleTime: 300_000, enabled });
export const useMessages = (key: string | null) =>
  useQuery({ queryKey: qk.messages(key ?? ''), queryFn: () => endpoints.messages(key!), enabled: !!key });

export const useConflicts = () =>
  useQuery({ queryKey: qk.conflicts, queryFn: endpoints.conflicts, enabled: getCapabilities().localProfiles });

export const useQuizzes = (courseId?: string | null) =>
  useQuery({ queryKey: qk.quizzes(courseId), queryFn: () => endpoints.quizzes(courseId) });
export const useQuiz = (id: string) => useQuery({ queryKey: qk.quiz(id), queryFn: () => endpoints.quiz(id) });

/** Teacher authoring (ADR-011): is the Moodle plugin there? Only asked when the user can edit. */
export const useAuthoringStatus = (enabled: boolean) =>
  useQuery({ queryKey: qk.authoringStatus, queryFn: endpoints.authoring.status, enabled, staleTime: 300_000, retry: false });
/** A quiz as the editor sees it (settings + questions). Always from Moodle: online only. */
export const useQuizEditor = (moduleId: string | null) =>
  useQuery({ queryKey: qk.quizEditor(moduleId ?? ''), queryFn: () => endpoints.authoring.quiz(moduleId!), enabled: !!moduleId, staleTime: 0, retry: false });
/** An assignment's settings as the editor sees them (ADR-015). Always from Moodle: online only. */
export const useAssignmentEditor = (moduleId: string | null) =>
  useQuery({ queryKey: qk.assignmentEditor(moduleId ?? ''), queryFn: () => endpoints.authoring.assignment(moduleId!), enabled: !!moduleId, staleTime: 0, retry: false });

/** ADR-013: the courses a student can ask to join (online only). */
export const useCatalogue = (enabled = true) => useQuery({ queryKey: qk.catalogue, queryFn: endpoints.catalogue, enabled, staleTime: 30_000 });
/** My enrolment requests and their outcome (also feeds the notification bell). */
export const useMyEnrolmentRequests = (enabled = true) =>
  useQuery({ queryKey: qk.myEnrolmentRequests, queryFn: endpoints.enrolmentRequests.mine, enabled, staleTime: 60_000, retry: false });
/** Teachers and admins: requests for their courses (one course, or all); pending by default. */
export const useEnrolmentReview = (moodleCourseId: number | null | undefined, enabled = true, status: EnrolmentReviewStatus = 'PENDING') =>
  useQuery({
    queryKey: qk.enrolmentReview(moodleCourseId, status),
    queryFn: () => endpoints.enrolmentRequests.review(moodleCourseId, status),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
/** ADR-014: the courses the caller may review, with their enrolment period. */
export const useEnrolmentWindows = (enabled = true) =>
  useQuery({ queryKey: qk.enrolmentWindows, queryFn: endpoints.enrolmentWindows.list, enabled, staleTime: 60_000, retry: false });
/** One course's enrolment period (course page). */
export const useEnrolmentWindow = (moodleCourseId: number | null | undefined, enabled = true) =>
  useQuery({
    queryKey: qk.enrolmentWindow(moodleCourseId ?? 0),
    queryFn: () => endpoints.enrolmentWindows.get(moodleCourseId!),
    enabled: enabled && !!moodleCourseId,
    staleTime: 60_000,
    retry: false,
  });

/** Public announcement (no auth). Refreshed every 5 min; failures are silent. */
export const usePublicConfig = () =>
  useQuery({ queryKey: qk.publicConfig, queryFn: endpoints.publicConfig, refetchInterval: 300_000, retry: false });
