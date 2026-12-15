import { MoodleApiError, MoodleUnreachableError } from './errors.ts';
import { flattenParams } from './params.ts';
import type {
  MoodleAssignmentsResponse,
  MoodleCalendarEvent,
  MoodleCourseUserProfile,
  MoodleEnrolledUser,
  MoodleGradeItemsResponse,
  MoodleSection,
  MoodleSiteInfo,
  MoodleSubmissionStatus,
  MoodleUserCourse,
} from './types.ts';

export interface MoodleClientOptions {
  /** MOODLE_URL, e.g. http://localhost:8080 (no trailing slash needed) */
  baseUrl: string;
  /** Web service shortname, e.g. moodle_mobile_app */
  service: string;
  /** Per-request timeout. Connectivity is poor in the target context; fail fast. */
  timeoutMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

export interface MoodleCallResult<T> {
  data: T;
  /** Moodle server time (unix seconds) from the HTTP Date header — the sync cursor source. */
  serverTime: number;
}

/** Web-service functions the app relies on (contract carried over from the prototype). */
export const MOODLE_WS = {
  siteInfo: 'core_webservice_get_site_info',
  usersCourses: 'core_enrol_get_users_courses',
  courseUserProfiles: 'core_user_get_course_user_profiles',
  enrolledUsers: 'core_enrol_get_enrolled_users',
  getCourses: 'core_course_get_courses',
  getContents: 'core_course_get_contents',
  selfEnrol: 'enrol_self_enrol_user',
  manualEnrol: 'enrol_manual_enrol_users',
  getResources: 'mod_resource_get_resources_by_courses',
  getFolders: 'mod_folder_get_folders_by_courses',
  getUrls: 'mod_url_get_urls_by_courses',
  getAssignments: 'mod_assign_get_assignments',
  getSubmissions: 'mod_assign_get_submissions',
  getSubmissionStatus: 'mod_assign_get_submission_status',
  saveSubmission: 'mod_assign_save_submission',
  submitForGrading: 'mod_assign_submit_for_grading',
  saveGrade: 'mod_assign_save_grade',
  getCalendarEvents: 'core_calendar_get_calendar_events',
  createCalendarEvents: 'core_calendar_create_calendar_events',
  deleteCalendarEvents: 'core_calendar_delete_calendar_events',
  gradeItems: 'gradereport_user_get_grade_items',
  updateUsers: 'core_user_update_users',
} as const;

const QUIZ_PREFLIGHT = [{ name: 'confirmdatasaved', value: '1' }];

/** A quiz as local_mcauthoring_save_quiz takes it and local_mcauthoring_get_quiz returns it. */
export interface MoodleQuizDefinition {
  name: string;
  intro: string;
  timeopen: number;
  timeclose: number;
  /** seconds */
  timelimit: number;
  attempts: number;
  grade: number;
  visible: boolean;
  questions: {
    qtype: string;
    /** HTML */
    text: string;
    mark: number;
    single: boolean;
    trueiscorrect: boolean;
    answers: { text: string; fraction: number; tolerance: number }[];
  }[];
}

/** An assignment as local_mcauthoring_save_assign takes it and local_mcauthoring_get_assign returns it (ADR-015). */
export interface MoodleAssignDefinition {
  name: string;
  /** HTML */
  intro: string;
  visible: boolean;
  allowsubmissionsfromdate: number;
  duedate: number;
  cutoffdate: number;
  gradingduedate: number;
  grade: number;
  onlinetext: boolean;
  file: boolean;
  maxfiles: number;
  /** 0 = the course limit */
  maxbytes: number;
}

export class MoodleClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: MoodleClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  /**
   * Call a web-service function with a user's token.
   * Throws MoodleApiError (Moodle said no) or MoodleUnreachableError (no answer).
   */
  async call<T>(wsfunction: string, params: Record<string, unknown>, token: string): Promise<MoodleCallResult<T>> {
    const body = new URLSearchParams([
      ['wstoken', token],
      ['wsfunction', wsfunction],
      ['moodlewsrestformat', 'json'],
      ...flattenParams(params),
    ]);
    const res = await this.post(`${this.baseUrl}/webservice/rest/server.php`, body);
    const data = await this.readJson(res);
    if (isMoodleError(data)) {
      throw new MoodleApiError(data.errorcode ?? 'unknown', data.message ?? 'Moodle error', data.exception);
    }
    return { data: data as T, serverTime: serverTimeFrom(res) };
  }

  /**
   * Exchange credentials for a token (POST /login/token.php).
   * Credentials go in the POST body, never in the URL (URLs end up in logs).
   */
  async getToken(username: string, password: string): Promise<string> {
    const body = new URLSearchParams({ username, password, service: this.opts.service });
    const res = await this.post(`${this.baseUrl}/login/token.php`, body);
    const data = (await this.readJson(res)) as { token?: string; error?: string; errorcode?: string };
    if (data.token) return data.token;
    throw new MoodleApiError(data.errorcode ?? 'invalidlogin', data.error ?? 'Could not obtain a Moodle token');
  }

  // ---- typed helpers for the functions used so far ----

  getSiteInfo(token: string) {
    return this.call<MoodleSiteInfo>(MOODLE_WS.siteInfo, {}, token);
  }

  getUserCourses(token: string, moodleUserId: number) {
    return this.call<MoodleUserCourse[]>(MOODLE_WS.usersCourses, { userid: moodleUserId }, token);
  }

  getCourseContents(token: string, courseId: number) {
    return this.call<MoodleSection[]>(MOODLE_WS.getContents, { courseid: courseId }, token);
  }

  /** The user's own profile in each course — includes their roles there. */
  getCourseUserProfiles(token: string, moodleUserId: number, courseIds: number[]) {
    if (courseIds.length === 0) return Promise.resolve({ data: [] as MoodleCourseUserProfile[], serverTime: nowSec() });
    return this.call<MoodleCourseUserProfile[]>(
      MOODLE_WS.courseUserProfiles,
      { userlist: courseIds.map((courseid) => ({ userid: moodleUserId, courseid })) },
      token,
    );
  }

  getAssignments(token: string, courseIds: number[]) {
    return this.call<MoodleAssignmentsResponse>(MOODLE_WS.getAssignments, { courseids: courseIds }, token);
  }

  getSubmissionStatus(token: string, assignId: number) {
    return this.call<MoodleSubmissionStatus>(MOODLE_WS.getSubmissionStatus, { assignid: assignId }, token);
  }

  /**
   * Save (or overwrite) the user's submission: online text (HTML) and,
   * optionally, the files of a draft area. Moodle REPLACES the submission's
   * file set with the draft area's content, so pass the full set; omit
   * `draftItemId` to leave the existing files untouched.
   */
  saveOnlineTextSubmission(token: string, assignId: number, html: string, draftItemId?: number) {
    return this.call<unknown[]>(
      MOODLE_WS.saveSubmission,
      {
        assignmentid: assignId,
        plugindata: {
          onlinetext_editor: { text: html, format: 1, itemid: 0 },
          ...(draftItemId !== undefined ? { files_filemanager: draftItemId } : {}),
        },
      },
      token,
    );
  }

  /** Upload files into a new draft area (webservice/upload.php); returns its itemid. */
  async uploadDraftFiles(token: string, files: { filename: string; mimeType: string | null; data: Uint8Array }[]): Promise<number> {
    const form = new FormData();
    form.set('token', token);
    form.set('filearea', 'draft');
    form.set('itemid', '0'); // 0 = create a new draft area; every file of this request lands in it
    files.forEach((f, i) =>
      form.set(`file_${i + 1}`, new Blob([new Uint8Array(f.data)], { type: f.mimeType ?? 'application/octet-stream' }), f.filename),
    );
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/webservice/upload.php`, { method: 'POST', body: form, signal: AbortSignal.timeout(300_000) });
    } catch (err) {
      throw new MoodleUnreachableError(`Moodle unreachable at ${this.baseUrl}`, { cause: err });
    }
    if (res.status >= 500) throw new MoodleUnreachableError(`Moodle returned HTTP ${res.status}`);
    const data = (await this.readJson(res)) as { itemid?: number; error?: string; errorcode?: string; exception?: string; message?: string }[] | { error?: string; errorcode?: string; exception?: string; message?: string };
    if (!Array.isArray(data)) throw new MoodleApiError(data.errorcode ?? 'uploadfailed', data.error ?? data.message ?? 'Upload failed', data.exception);
    const itemid = data[0]?.itemid;
    if (!itemid) throw new MoodleApiError('uploadfailed', 'Upload failed');
    return itemid;
  }

  submitForGrading(token: string, assignId: number) {
    return this.call<unknown[]>(MOODLE_WS.submitForGrading, { assignmentid: assignId, acceptsubmissionstatement: true }, token);
  }

  /** Teacher: every student's submission for these assignments. */
  getSubmissions(token: string, assignIds: number[]) {
    return this.call<{
      assignments: { assignmentid: number; submissions: { id: number; userid: number; status: string; timemodified: number; attemptnumber: number; gradingstatus?: string; plugins?: { type: string; editorfields?: { name: string; text: string }[]; fileareas?: { area: string; files?: { filename: string; filesize: number; mimetype: string }[] }[] }[] }[] }[];
    }>(MOODLE_WS.getSubmissions, { assignmentids: assignIds }, token);
  }

  /** Teacher: grades given so far ("No grades found" comes back as a warning with an empty list). */
  getAssignGrades(token: string, assignIds: number[]) {
    return this.call<{ assignments: { assignmentid: number; grades: { userid: number; grade: string; timemodified: number }[] }[] }>(
      'mod_assign_get_grades', { assignmentids: assignIds }, token,
    );
  }

  /** Teacher: grade a student's latest attempt, with a text comment. */
  saveGrade(token: string, assignId: number, studentId: number, grade: number, feedback: string) {
    return this.call<null>(
      MOODLE_WS.saveGrade,
      {
        assignmentid: assignId, userid: studentId, grade, attemptnumber: -1, addattempt: false, workflowstate: '', applytoall: true,
        plugindata: { assignfeedbackcomments_editor: { text: feedback, format: 1 } },
      },
      token,
    );
  }

  getGradeItems(token: string, courseId: number, moodleUserId: number) {
    return this.call<MoodleGradeItemsResponse>(MOODLE_WS.gradeItems, { courseid: courseId, userid: moodleUserId }, token);
  }

  getCalendarEvents(token: string, courseIds: number[]) {
    return this.call<{ events: MoodleCalendarEvent[] }>(
      MOODLE_WS.getCalendarEvents,
      { events: { courseids: courseIds }, options: { userevents: true, siteevents: true } },
      token,
    );
  }

  createUserEvent(token: string, e: { name: string; description: string; timestart: number; timeduration: number }) {
    return this.call<{ events: MoodleCalendarEvent[] }>(
      MOODLE_WS.createCalendarEvents,
      { events: [{ ...e, format: 1, eventtype: 'user' }] },
      token,
    );
  }

  deleteEvent(token: string, eventId: number) {
    return this.call<unknown>(MOODLE_WS.deleteCalendarEvents, { events: [{ eventid: eventId, repeat: 0 }] }, token);
  }

  // ---- quizzes (ADR-006) ----
  // The offline-attempts access rule refuses every attempt call without the
  // "confirmdatasaved" preflight (the official Moodle app sends it too).

  getQuizzes(token: string, courseIds: number[]) {
    return this.call<{ quizzes: { id: number; course: number; coursemodule: number; name: string; intro?: string; allowofflineattempts?: number; timelimit: number; grade: number; sumgrades: number; timeclose: number }[] }>(
      'mod_quiz_get_quizzes_by_courses', { courseids: courseIds }, token,
    );
  }

  startQuizAttempt(token: string, quizId: number) {
    return this.call<{ attempt: { id: number; uniqueid: number; state: string } }>(
      'mod_quiz_start_attempt', { quizid: quizId, preflightdata: QUIZ_PREFLIGHT }, token,
    );
  }

  getUserQuizAttempts(token: string, quizId: number, status: 'unfinished' | 'finished' | 'all') {
    return this.call<{ attempts: { id: number; uniqueid: number; state: string; sumgrades: number | null }[] }>(
      'mod_quiz_get_user_attempts', { quizid: quizId, status }, token,
    );
  }

  getQuizAttemptPage(token: string, attemptId: number, page: number) {
    return this.call<{ nextpage: number; questions: { slot: number; type: string; page: number; number?: string; html: string; sequencecheck: number; maxmark?: number }[] }>(
      'mod_quiz_get_attempt_data', { attemptid: attemptId, page, preflightdata: QUIZ_PREFLIGHT }, token,
    );
  }

  processQuizAttempt(token: string, attemptId: number, data: { name: string; value: string }[], finish: boolean) {
    return this.call<{ state: string; warnings: unknown[] }>(
      'mod_quiz_process_attempt',
      { attemptid: attemptId, data, finishattempt: finish, timeup: false, preflightdata: QUIZ_PREFLIGHT },
      token,
    );
  }

  // ---- authoring (local_mcauthoring plugin, ADR-011) ----
  // Run as the teacher (their own token): Moodle checks their capabilities.

  authoringAddSection(token: string, courseId: number, name: string) {
    return this.call<{ sectionid: number; section: number }>('local_mcauthoring_add_section', { courseid: courseId, name }, token);
  }

  authoringRenameSection(token: string, sectionId: number, name: string) {
    return this.call<{ status: boolean }>('local_mcauthoring_rename_section', { sectionid: sectionId, name }, token);
  }

  authoringDeleteSection(token: string, sectionId: number) {
    return this.call<{ status: boolean }>('local_mcauthoring_delete_section', { sectionid: sectionId }, token);
  }

  authoringAddModule(
    token: string,
    m: { courseid: number; section: number; modname: 'page' | 'url' | 'resource' | 'label'; name?: string; intro?: string; content?: string; externalurl?: string; draftitemid?: number; visible?: boolean },
  ) {
    return this.call<{ cmid: number; instance: number }>('local_mcauthoring_add_module', m, token);
  }

  authoringUpdateModule(token: string, cmid: number, change: { name?: string; visible?: boolean }) {
    return this.call<{ status: boolean }>(
      'local_mcauthoring_update_module',
      { cmid, name: change.name ?? '', visible: change.visible === undefined ? -1 : change.visible ? 1 : 0 },
      token,
    );
  }

  authoringDeleteModule(token: string, cmid: number) {
    return this.call<{ status: boolean }>('local_mcauthoring_delete_module', { cmid }, token);
  }

  authoringSaveQuiz(token: string, q: MoodleQuizDefinition & { courseid: number; section?: number; cmid?: number; replacequestions?: boolean }) {
    return this.call<{ cmid: number; quizid: number }>('local_mcauthoring_save_quiz', { ...q }, token);
  }

  authoringGetQuiz(token: string, cmid: number) {
    return this.call<MoodleQuizDefinition & { cmid: number; quizid: number; hasattempts: boolean }>('local_mcauthoring_get_quiz', { cmid }, token);
  }

  authoringSaveAssign(token: string, a: MoodleAssignDefinition & { courseid: number; section?: number; cmid?: number }) {
    return this.call<{ cmid: number; assignid: number }>('local_mcauthoring_save_assign', { ...a }, token);
  }

  authoringGetAssign(token: string, cmid: number) {
    return this.call<MoodleAssignDefinition & { cmid: number; assignid: number; section: number; hassubmissions: boolean }>('local_mcauthoring_get_assign', { cmid }, token);
  }

  getEnrolledUsers(token: string, courseId: number) {
    return this.call<MoodleEnrolledUser[]>(MOODLE_WS.enrolledUsers, { courseid: courseId }, token);
  }

  // ---- admin service (server token; moodle_client_admin) ----

  /** All courses of the site (the front page "site" course is filtered out). */
  async adminGetCourses(token: string) {
    const r = await this.call<{ id: number; fullname: string; shortname: string; categoryid: number; visible: number; startdate: number; format: string; summary?: string }[]>(
      MOODLE_WS.getCourses, {}, token,
    );
    return r.data.filter((c) => c.format !== 'site');
  }

  async adminCreateUser(token: string, u: { username: string; password: string; firstname: string; lastname: string; email: string }) {
    // No `lang`: Moodle rejects codes whose language pack isn't installed; the site default applies.
    const r = await this.call<{ id: number; username: string }[]>(
      'core_user_create_users',
      { users: [{ ...u, auth: 'manual' }] },
      token,
    );
    return r.data[0]!;
  }

  /** Enrol users in courses through the manual enrolment plugin. roleid: Moodle role id. */
  adminEnrol(token: string, enrolments: { roleid: number; userid: number; courseid: number }[]) {
    return this.call<null>(MOODLE_WS.manualEnrol, { enrolments }, token);
  }

  /** Remove manual enrolments (the user leaves the course; their work stays in Moodle). */
  adminUnenrol(token: string, enrolments: { userid: number; courseid: number }[]) {
    return this.call<null>('enrol_manual_unenrol_users', { enrolments }, token);
  }

  async adminCreateCourse(token: string, c: { fullname: string; shortname: string; categoryid: number; startdate: number }) {
    const r = await this.call<{ id: number; shortname: string }[]>('core_course_create_courses', { courses: [{ ...c, visible: 1 }] }, token);
    return r.data[0]!;
  }

  async adminGetCategories(token: string) {
    const r = await this.call<{ id: number; name: string; parent: number; sortorder: number }[]>('core_course_get_categories', {}, token);
    return r.data;
  }

  /** Exact lookup (ADR-013: is this username / e-mail already used?). Unknown values are simply absent. */
  async adminGetUsersByField(token: string, field: 'username' | 'email' | 'id', values: (string | number)[]) {
    const r = await this.call<{ id: number; username: string; email?: string; fullname?: string }[]>(
      'core_user_get_users_by_field', { field, values }, token,
    );
    return r.data;
  }

  /**
   * People search for enrolment pickers: Moodle ANDs criteria, so first name,
   * last name and e-mail are queried separately ('%' = LIKE) and merged.
   */
  async adminSearchUsers(token: string, query: string) {
    type U = { id: number; username: string; firstname: string; lastname: string; fullname?: string; email?: string; suspended?: boolean };
    const value = `%${query.replace(/[%_]/g, '')}%`;
    const results = await Promise.all(
      (['firstname', 'lastname', 'email'] as const).map((key) =>
        this.call<{ users: U[] }>('core_user_get_users', { criteria: [{ key, value }] }, token).then((r) => r.data.users),
      ),
    );
    const byId = new Map<number, U>();
    for (const u of results.flat()) if (u.username !== 'guest' && !u.suspended) byId.set(u.id, u);
    return [...byId.values()];
  }

  /**
   * Download a file Moodle referenced (pluginfile.php URL from a WS response).
   * Only URLs on the configured Moodle origin are fetched (no SSRF via
   * stored URLs); the token is added as Moodle's WS file API expects.
   */
  async fetchFile(fileUrl: string, token: string, timeoutMs = 300_000): Promise<Buffer> {
    let url: URL;
    try {
      url = new URL(fileUrl);
    } catch {
      throw new MoodleApiError('invalidfileurl', 'Invalid file URL');
    }
    if (url.origin !== new URL(this.baseUrl).origin) throw new MoodleApiError('invalidfileurl', 'File is not on the Moodle server');
    url.searchParams.set('token', token);
    let res: Response;
    try {
      res = await this.fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new MoodleUnreachableError(`Moodle unreachable at ${this.baseUrl}`, { cause: err });
    }
    if (res.status >= 500) throw new MoodleUnreachableError(`Moodle returned HTTP ${res.status}`);
    if (!res.ok) throw new MoodleApiError('filenotavailable', `File not available (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  // ---- internals ----

  private async post(url: string, body: URLSearchParams): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new MoodleUnreachableError(`Moodle unreachable at ${this.baseUrl}`, { cause: err });
    }
    if (res.status >= 500) throw new MoodleUnreachableError(`Moodle returned HTTP ${res.status}`);
    return res;
  }

  private async readJson(res: Response): Promise<unknown> {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      // HTML instead of JSON usually means a proxy/login page or a misconfigured URL.
      throw new MoodleUnreachableError(`Moodle did not return JSON (HTTP ${res.status})`);
    }
  }
}

interface MoodleErrorShape {
  exception?: string;
  errorcode?: string;
  message?: string;
}

function isMoodleError(data: unknown): data is MoodleErrorShape {
  return typeof data === 'object' && data !== null && !Array.isArray(data) && 'exception' in data;
}

function serverTimeFrom(res: Response): number {
  const date = res.headers.get('date');
  const ms = date ? Date.parse(date) : NaN;
  return Number.isNaN(ms) ? nowSec() : Math.floor(ms / 1000);
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}
