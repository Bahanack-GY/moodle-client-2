/**
 * One function per backend route. Paths are relative to runtime.apiBase
 * (central `/api/v1` in a browser, local `/api/v1` in Electron). Routes and
 * shapes follow @mc/types; the few marked MOCK-ONLY are not in the contract
 * yet (see src/api/types.ts).
 */
import type {
  AdminCategoryDto,
  CourseMemberDto,
  CreateCourseRequest,
  CreateCourseResponse,
  EnrolMembersRequest,
  MoodlePersonDto,
  AdminCourseDto,
  AdminDeviceDto,
  AdminOverviewDto,
  AdminUserDto,
  AuditEntryDto,
  AuthUser,
  ChatContactDto,
  CreateMoodleUserRequest,
  CreateMoodleUserResponse,
  PublicConfigDto,
  QuizAttemptDto,
  QuizDto,
  RealtimeTokenDto,
  SaveQuizAnswersRequest,
  ServerConfigDto,
  SetRoleRequest,
  UpdateServerConfigRequest,
  CalendarEventInput,
  ChatMessageDto,
  ConflictNoteDto,
  CourseImportResult,
  CreateProfileRequest,
  GradeDto,
  GradebookOverviewDto,
  GradeSubmissionRequest,
  GradingItemDto,
  LocalLoginRequest,
  LocalProfileDto,
  LoginRequest,
  LoginResponse,
  MediaFileDto,
  SaveSubmissionRequest,
  SendChatMessageRequest,
  SubmissionDto,
  SyncStateDto,
  CallDto,
  CallJoinDto,
  CurrentCallDto,
  StartCallRequest,
  AuthoringResultDto,
  AuthoringStatusDto,
  CreateContentRequest,
  AssignmentDraftDto,
  AssignmentEditorDto,
  CreateAssignmentRequest,
  CreateQuizRequest,
  QuizDraftDto,
  QuizEditorDto,
  UpdateModuleRequest,
  ApproveTeacherApplicationRequest,
  BulkDecideEnrolmentRequests,
  BulkDecisionResultDto,
  CatalogueCourseDto,
  CreateEnrolmentRequest,
  EnrolmentRequestDto,
  EnrolmentReviewStatus,
  EnrolmentWindowDto,
  ReviewableCourseDto,
  UpdateEnrolmentWindowRequest,
  StudentSignupRequest,
  TeacherApplicationDto,
  TeacherApplicationReceiptDto,
  TeacherApplicationSummaryDto,
  CourseParticipantDto,
} from '@mc/types';
import { api, getApiBase, tokenStore } from './client.ts';
import type {
  AssignmentView,
  CalendarEventView,
  ConversationView,
  CourseDetail,
  CourseListItem,
} from './types.ts';

const silent = { silent: true } as const;
const q = (params: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) s.set(k, v);
  const str = s.toString();
  return str ? `?${str}` : '';
};
const enc = encodeURIComponent;

export const endpoints = {
  // --- health (public) ---
  health: (signal?: AbortSignal) =>
    api<{ status: string; tier: 'central' | 'local'; time: string }>('/health', { signal, silent: true }),

  // --- auth (both tiers) ---
  login: (body: LoginRequest) => api<LoginResponse>('/auth/login', { method: 'POST', body, ...silent }),
  localLogin: (body: LocalLoginRequest) => api<LoginResponse>('/auth/login', { method: 'POST', body, ...silent }),
  me: () => api<AuthUser>('/auth/me'),
  reconnect: (password: string) =>
    api<AuthUser | void>('/auth/moodle/reconnect', { method: 'POST', body: { password }, ...silent }),

  // --- local profiles (desktop) ---
  profiles: () => api<LocalProfileDto[]>('/profiles'),
  createProfile: (body: CreateProfileRequest) => api<LocalProfileDto>('/profiles', { method: 'POST', body, ...silent }),
  deleteProfile: (id: string) => api<void>(`/profiles/${enc(id)}`, { method: 'DELETE' }),

  // --- sync (desktop) ---
  syncStatus: () => api<SyncStateDto>('/sync/status'),
  syncNow: () => api<SyncStateDto>('/sync/now', { method: 'POST' }),
  conflicts: () => api<ConflictNoteDto[]>('/sync/conflicts'),
  conflictSeen: (id: string) => api<void>(`/sync/conflicts/${enc(id)}/seen`, { method: 'POST' }),

  // --- courses (both tiers) ---
  courses: () => api<CourseListItem[]>('/courses'),
  course: (id: string) => api<CourseDetail>(`/courses/${enc(id)}`),
  courseParticipants: (id: string) => api<CourseParticipantDto[]>(`/courses/${enc(id)}/participants`),
  refreshCourses: () => api<CourseImportResult>('/courses/refresh', { method: 'POST' }),

  // --- files / media library ---
  files: (courseId?: string | null) => api<MediaFileDto[]>(`/files${q({ courseId })}`),
  /** Desktop: store the file on this device. */
  downloadFile: (id: string) => api<MediaFileDto>(`/files/${enc(id)}/download`, { method: 'POST' }),
  /** Desktop: remove the file from this device. */
  removeDownload: (id: string) => api<MediaFileDto>(`/files/${enc(id)}/download`, { method: 'DELETE' }),
  /** URL of the bytes. Needs the bearer token, so fetch it with fileBlob(). */
  fileContentUrl: (id: string) => `${getApiBase()}/files/${enc(id)}/content`,
  fileBlob: async (id: string, signal?: AbortSignal): Promise<Blob> => {
    const token = tokenStore.get();
    const res = await fetch(endpoints.fileContentUrl(id), {
      signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },

  // --- assignments ---
  assignments: (courseId?: string | null) => api<AssignmentView[]>(`/assignments${q({ courseId })}`),
  assignment: (id: string) => api<AssignmentView>(`/assignments/${enc(id)}`),
  saveSubmission: (id: string, body: SaveSubmissionRequest) =>
    api<SubmissionDto>(`/assignments/${enc(id)}/submission`, { method: 'PUT', body }),
  /** Attach a file to my submission (multipart field "file"); saved with the next PUT. */
  uploadFile: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api<SubmissionDto>(`/assignments/${enc(id)}/submission/files`, { method: 'POST', body: fd });
  },
  removeSubmissionFile: (id: string, fileId: string) =>
    api<SubmissionDto>(`/assignments/${enc(id)}/submission/files/${enc(fileId)}`, { method: 'DELETE' }),

  // --- teacher grading ---
  gradingQueue: (assignmentId?: string | null) => api<GradingItemDto[]>(`/grading/queue${q({ assignmentId })}`),
  gradeSubmission: (submissionId: string, body: GradeSubmissionRequest) =>
    api<GradingItemDto>(`/grading/${enc(submissionId)}`, { method: 'PUT', body }),

  // --- grades (read-only) ---
  grades: (courseId?: string | null) => api<GradeDto[]>(`/grades${q({ courseId })}`),
  /** Teacher grid (TEACHER/ADMIN): students × assignments. */
  gradebookOverview: (courseId: string) => api<GradebookOverviewDto>(`/grades/${enc(courseId)}/overview`),

  // --- calendar ---
  events: (from: string, to: string) => api<CalendarEventView[]>(`/events${q({ from, to })}`),
  createEvent: (body: CalendarEventInput) => api<CalendarEventView>('/events', { method: 'POST', body }),
  updateEvent: (id: string, body: CalendarEventInput) =>
    api<CalendarEventView>(`/events/${enc(id)}`, { method: 'PUT', body }),
  deleteEvent: (id: string) => api<void>(`/events/${enc(id)}`, { method: 'DELETE' }),

  // --- chat (direct messages; no realtime in Phase 2) ---
  conversations: () => api<ConversationView[]>('/chat/conversations'),
  /** People from my courses I can start a conversation with (teachers first). */
  contacts: () => api<ChatContactDto[]>('/chat/contacts'),
  messages: (key: string) => api<ChatMessageDto[]>(`/chat/conversations/${enc(key)}/messages`),
  sendMessage: (body: SendChatMessageRequest) => api<ChatMessageDto>('/chat/messages', { method: 'POST', body }),
  /** Realtime delivery (ADR-005): LiveKit token for the personal inbox room. */
  realtimeToken: () => api<RealtimeTokenDto>('/chat/realtime-token', { silent: true }),
  /** Desktop: hand a message received in realtime to the local backend. */
  inboundMessage: (body: ChatMessageDto) => api<ChatMessageDto>('/chat/inbound', { method: 'POST', body, silent: true }),
  /** Share a file in a conversation (from the thread or a call; ADR-010). Online only. */
  sendChatFile: (recipientMoodleUserId: number, file: File) => {
    const fd = new FormData();
    fd.append('recipientMoodleUserId', String(recipientMoodleUserId));
    fd.append('file', file);
    return api<ChatMessageDto>('/chat/files', { method: 'POST', body: fd });
  },
  /** Bytes of a shared file (needs the bearer token). */
  chatFileBlob: async (fileId: string, signal?: AbortSignal): Promise<Blob> => {
    const token = tokenStore.get();
    const res = await fetch(`${getApiBase()}/chat/files/${enc(fileId)}/content`, { signal, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },

  // --- calls (ADR-010; online only) ---
  calls: {
    start: (body: StartCallRequest) => api<CallJoinDto>('/calls', { method: 'POST', body }),
    current: () => api<CurrentCallDto>('/calls/current', { silent: true }),
    accept: (id: string) => api<CallJoinDto>(`/calls/${enc(id)}/accept`, { method: 'POST' }),
    decline: (id: string) => api<CallDto>(`/calls/${enc(id)}/decline`, { method: 'POST', silent: true }),
    hangup: (id: string) => api<CallDto>(`/calls/${enc(id)}/hangup`, { method: 'POST', silent: true }),
  },

  // --- quizzes (ADR-006) ---
  quizzes: (courseId?: string | null) => api<QuizDto[]>(`/quizzes${q({ courseId })}`),
  quiz: (id: string) => api<QuizDto>(`/quizzes/${enc(id)}`),
  /** Start or resume an attempt and download every page (needs the network once). */
  startQuizAttempt: (quizId: string) => api<QuizAttemptDto>(`/quizzes/${enc(quizId)}/attempts`, { method: 'POST' }),
  saveQuizAnswers: (attemptId: string, body: SaveQuizAnswersRequest) =>
    api<QuizAttemptDto>(`/quiz-attempts/${enc(attemptId)}`, { method: 'PUT', body }),

  // --- teacher authoring (ADR-011; online only) ---
  authoring: {
    status: () => api<AuthoringStatusDto>('/authoring/status', { silent: true }),
    addSection: (courseId: string, name: string) =>
      api<AuthoringResultDto>(`/authoring/courses/${enc(courseId)}/sections`, { method: 'POST', body: { name } }),
    renameSection: (sectionId: string, name: string) =>
      api<AuthoringResultDto>(`/authoring/sections/${enc(sectionId)}`, { method: 'PATCH', body: { name } }),
    deleteSection: (sectionId: string) => api<AuthoringResultDto>(`/authoring/sections/${enc(sectionId)}`, { method: 'DELETE' }),
    addContent: (courseId: string, body: CreateContentRequest) =>
      api<AuthoringResultDto>(`/authoring/courses/${enc(courseId)}/contents`, { method: 'POST', body }),
    /** One file resource per file (multipart "files"; `name` titles a single file). */
    addFiles: (courseId: string, sectionId: string, files: File[], name?: string) => {
      const fd = new FormData();
      fd.append('sectionId', sectionId);
      if (name) fd.append('name', name);
      for (const f of files) fd.append('files', f);
      return api<AuthoringResultDto>(`/authoring/courses/${enc(courseId)}/files`, { method: 'POST', body: fd });
    },
    updateModule: (moduleId: string, body: UpdateModuleRequest) =>
      api<AuthoringResultDto>(`/authoring/modules/${enc(moduleId)}`, { method: 'PATCH', body }),
    deleteModule: (moduleId: string) => api<AuthoringResultDto>(`/authoring/modules/${enc(moduleId)}`, { method: 'DELETE' }),
    createQuiz: (courseId: string, body: CreateQuizRequest) =>
      api<AuthoringResultDto>(`/authoring/courses/${enc(courseId)}/quizzes`, { method: 'POST', body }),
    quiz: (moduleId: string) => api<QuizEditorDto>(`/authoring/quizzes/${enc(moduleId)}`),
    updateQuiz: (moduleId: string, body: QuizDraftDto) =>
      api<AuthoringResultDto>(`/authoring/quizzes/${enc(moduleId)}`, { method: 'PUT', body }),
    // Assignments (ADR-015); deleted like any content (deleteModule).
    createAssignment: (courseId: string, body: CreateAssignmentRequest) =>
      api<AuthoringResultDto>(`/authoring/courses/${enc(courseId)}/assignments`, { method: 'POST', body }),
    assignment: (moduleId: string) => api<AssignmentEditorDto>(`/authoring/assignments/${enc(moduleId)}`),
    updateAssignment: (moduleId: string, body: AssignmentDraftDto) =>
      api<AuthoringResultDto>(`/authoring/assignments/${enc(moduleId)}`, { method: 'PUT', body }),
  },

  // --- self-registration (ADR-013; public; online only) ---
  registration: {
    signupStudent: (body: StudentSignupRequest) =>
      api<LoginResponse>('/registration/students', { method: 'POST', body, ...silent }),
    /** Multipart: the form's fields + files "identity", "credential", optional "other". */
    applyTeacher: (form: FormData) =>
      api<TeacherApplicationReceiptDto>('/registration/teachers', { method: 'POST', body: form, ...silent }),
  },

  // --- course catalogue & enrolment requests (ADR-013; online only) ---
  catalogue: () => api<CatalogueCourseDto[]>('/catalogue/courses'),
  enrolmentRequests: {
    mine: () => api<EnrolmentRequestDto[]>('/enrolment-requests'),
    create: (body: CreateEnrolmentRequest) => api<EnrolmentRequestDto>('/enrolment-requests', { method: 'POST', body }),
    cancel: (id: string) => api<EnrolmentRequestDto>(`/enrolment-requests/${enc(id)}/cancel`, { method: 'POST' }),
    /** Requests the caller may decide (teachers: their courses). PENDING by default; DECIDED = history. */
    review: (moodleCourseId?: number | null, status: EnrolmentReviewStatus = 'PENDING') => {
      const q = new URLSearchParams();
      if (moodleCourseId) q.set('moodleCourseId', String(moodleCourseId));
      if (status !== 'PENDING') q.set('status', status);
      const qs = q.toString();
      return api<EnrolmentRequestDto[]>(`/enrolment-requests/review${qs ? `?${qs}` : ''}`);
    },
    /** Several decisions at once (ADR-014); per-item results. */
    bulk: (body: BulkDecideEnrolmentRequests) => api<BulkDecisionResultDto>('/enrolment-requests/bulk', { method: 'POST', body }),
    approve: (id: string) => api<EnrolmentRequestDto>(`/enrolment-requests/${enc(id)}/approve`, { method: 'POST' }),
    reject: (id: string, reason?: string) =>
      api<EnrolmentRequestDto>(`/enrolment-requests/${enc(id)}/reject`, { method: 'POST', body: reason ? { reason } : {} }),
  },
  // --- enrolment periods (ADR-014; teachers of the course, admins; online only) ---
  enrolmentWindows: {
    /** Courses the caller may review, with their period and pending count. */
    list: () => api<ReviewableCourseDto[]>('/enrolment-windows'),
    get: (moodleCourseId: number) => api<EnrolmentWindowDto>(`/enrolment-windows/${moodleCourseId}`),
    update: (moodleCourseId: number, body: UpdateEnrolmentWindowRequest) =>
      api<EnrolmentWindowDto>(`/enrolment-windows/${moodleCourseId}`, { method: 'PUT', body }),
  },

  // --- public config (no auth) ---
  publicConfig: () => api<PublicConfigDto>('/config/public', { silent: true }),

  // --- administration (web; ADMIN reads, SUPERADMIN acts) ---
  /** A teacher creates their own course (ADR-012, amended). */
  teaching: {
    categories: () => api<AdminCategoryDto[]>('/teaching/course-categories'),
    createCourse: (body: CreateCourseRequest) => api<CreateCourseResponse>('/teaching/courses', { method: 'POST', body }),
  },
  admin: {
    overview: () => api<AdminOverviewDto>('/admin/overview'),
    users: () => api<AdminUserDto[]>('/admin/users'),
    setRole: (id: string, body: SetRoleRequest) => api<AdminUserDto>(`/admin/users/${enc(id)}/role`, { method: 'PATCH', body }),
    createMoodleUser: (body: CreateMoodleUserRequest) =>
      api<CreateMoodleUserResponse>('/admin/moodle-users', { method: 'POST', body }),
    courses: () => api<AdminCourseDto[]>('/admin/courses'),
    categories: () => api<AdminCategoryDto[]>('/admin/course-categories'),
    createCourse: (body: CreateCourseRequest) => api<CreateCourseResponse>('/admin/courses', { method: 'POST', body }),
    courseMembers: (moodleId: number) => api<CourseMemberDto[]>(`/admin/courses/${moodleId}/members`),
    enrol: (moodleId: number, body: EnrolMembersRequest) =>
      api<CourseMemberDto[]>(`/admin/courses/${moodleId}/members`, { method: 'POST', body }),
    unenrol: (moodleId: number, moodleUserId: number) =>
      api<void>(`/admin/courses/${moodleId}/members/${moodleUserId}`, { method: 'DELETE' }),
    searchPeople: (q: string) => api<MoodlePersonDto[]>(`/admin/moodle-users?q=${encodeURIComponent(q)}`),
    audit: () => api<AuditEntryDto[]>('/admin/audit'),
    devices: () => api<AdminDeviceDto[]>('/admin/devices'),
    deleteDevice: (id: string) => api<void>(`/admin/devices/${enc(id)}`, { method: 'DELETE' }),
    config: () => api<ServerConfigDto>('/admin/config'),
    updateConfig: (body: UpdateServerConfigRequest) => api<ServerConfigDto>('/admin/config', { method: 'PATCH', body }),
    setServerToken: (token: string) =>
      api<ServerConfigDto>('/admin/config/server-token', { method: 'PUT', body: { token } }),
    // Teacher applications with identity documents: SUPERADMIN only (ADR-013).
    teacherApplications: (status: 'PENDING' | 'DECIDED') =>
      api<TeacherApplicationSummaryDto[]>(`/admin/teacher-applications?status=${status}`),
    teacherApplication: (id: string) => api<TeacherApplicationDto>(`/admin/teacher-applications/${enc(id)}`),
    /** The document's bytes (needs the bearer token), for the in-app viewer. */
    teacherDocumentBlob: async (id: string, docId: string, signal?: AbortSignal): Promise<Blob> => {
      const token = tokenStore.get();
      const res = await fetch(`${getApiBase()}/admin/teacher-applications/${enc(id)}/documents/${enc(docId)}`, {
        signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.blob();
    },
    approveTeacherApplication: (id: string, body: ApproveTeacherApplicationRequest) =>
      api<TeacherApplicationDto>(`/admin/teacher-applications/${enc(id)}/approve`, { method: 'POST', body }),
    rejectTeacherApplication: (id: string, reason: string) =>
      api<TeacherApplicationDto>(`/admin/teacher-applications/${enc(id)}/reject`, { method: 'POST', body: { reason } }),
  },
};
