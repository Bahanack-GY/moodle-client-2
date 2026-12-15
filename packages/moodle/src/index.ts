/**
 * @mc/moodle — typed client for the Moodle Web Services REST API.
 * Used ONLY by the central server; desktop clients never call Moodle directly.
 *
 * Why not an npm package (checked 2026-12): the closest candidates,
 * @webhare/moodle-webservice (last release 2024-04) and moodle-webservice
 * (2023-06), send username+password in the token.php URL query string (leaks
 * credentials into access logs), don't expose the response Date header (our
 * sync cursor source), and set no request timeout. This client is ~150 lines;
 * keep it thin and only add typed helpers for functions we actually call.
 */
export { MoodleClient, MOODLE_WS, type MoodleClientOptions, type MoodleCallResult, type MoodleQuizDefinition, type MoodleAssignDefinition } from './client.ts';
export { MoodleApiError, MoodleUnreachableError } from './errors.ts';
export { flattenParams } from './params.ts';
export { detectRole, TEACHER_ROLE_SHORTNAMES } from './roles.ts';
export type * from './types.ts';
