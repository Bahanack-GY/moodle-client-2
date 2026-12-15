/**
 * Shapes of the Moodle Web Service responses we use. Only the fields we read
 * are typed; Moodle returns more. Optional fields vary by Moodle version.
 */

export interface MoodleSiteInfo {
  sitename: string;
  username: string;
  firstname: string;
  lastname: string;
  fullname: string;
  userid: number;
  siteurl: string;
  userpictureurl?: string;
  userissiteadmin?: boolean;
  release?: string;
  version?: string;
  /** Web-service functions the token's service allows (used to detect optional plugins). */
  functions?: { name: string; version: string }[];
}

/** core_enrol_get_users_courses item */
export interface MoodleUserCourse {
  id: number;
  shortname: string;
  fullname: string;
  displayname?: string;
  summary?: string;
  category?: number;
  startdate?: number;
  enddate?: number;
  visible?: number;
  format?: string;
  courseimage?: string;
  timemodified?: number;
}

/** core_course_get_contents: one entry of a module's `contents` */
export interface MoodleModuleContent {
  type: 'file' | 'url' | 'content' | string;
  filename: string;
  filepath?: string | null;
  filesize?: number;
  fileurl?: string;
  timemodified?: number;
  mimetype?: string;
}

export interface MoodleModule {
  id: number; // course module id (cmid)
  name: string;
  instance?: number;
  modname: string;
  visible?: number;
  description?: string;
  url?: string;
  contents?: MoodleModuleContent[];
}

export interface MoodleSection {
  id: number;
  name: string;
  visible?: number;
  summary?: string;
  section?: number; // index
  modules: MoodleModule[];
}

/** mod_assign_get_assignments: courses[].assignments[] (shape verified on Moodle 5.3) */
export interface MoodleAssignment {
  id: number;
  cmid: number;
  course: number;
  name: string;
  intro?: string;
  duedate: number;
  cutoffdate: number;
  allowsubmissionsfromdate: number;
  grade: number;
  timemodified: number;
  maxattempts?: number;
  configs: { plugin: string; subtype: string; name: string; value: string }[];
}

export interface MoodleAssignmentsResponse {
  courses: { id: number; assignments: MoodleAssignment[] }[];
}

/** mod_assign_get_submission_status (only the parts we read) */
export interface MoodleSubmissionStatus {
  lastattempt?: {
    submission?: {
      id: number;
      userid: number;
      attemptnumber: number;
      status: 'new' | 'draft' | 'submitted' | 'reopened' | string;
      timemodified: number;
      plugins?: {
        type: string;
        editorfields?: { name: string; text: string; format: number }[];
        fileareas?: { area: string; files?: { filename: string; filesize: number; mimetype: string; fileurl: string }[] }[];
      }[];
    };
    canedit?: boolean;
    cansubmit?: boolean;
    locked?: boolean;
    gradingstatus?: string;
  };
  feedback?: {
    grade?: { grade: string | null; timemodified: number } | null;
    gradefordisplay?: string;
    plugins?: { type: string; editorfields?: { name: string; text: string }[] }[];
  };
}

/** gradereport_user_get_grade_items: usergrades[].gradeitems[] */
export interface MoodleGradeItem {
  id: number;
  itemname: string | null;
  itemtype: string; // mod | course | category | manual
  itemmodule: string | null;
  iteminstance: number | null;
  graderaw: number | null;
  grademax: number;
  percentageformatted?: string;
  feedback?: string;
}

export interface MoodleGradeItemsResponse {
  usergrades: { courseid: number; userid: number; gradeitems: MoodleGradeItem[] }[];
}

/** core_calendar_get_calendar_events: events[] */
export interface MoodleCalendarEvent {
  id: number;
  name: string;
  description?: string;
  eventtype: string; // user | course | site | group | due | open | close | ...
  timestart: number;
  timeduration: number;
  courseid: number;
  userid: number;
  modulename?: string;
  instance?: number;
  timemodified: number;
}

/** core_enrol_get_enrolled_users item */
export interface MoodleEnrolledUser {
  id: number;
  fullname: string;
  email?: string;
  profileimageurl?: string;
  roles?: { roleid: number; shortname: string }[];
}

/** core_user_get_course_user_profiles item */
export interface MoodleCourseUserProfile {
  id: number;
  roles?: { roleid: number; name: string; shortname: string }[];
  enrolledcourses?: { id: number; fullname: string; shortname: string }[];
}
