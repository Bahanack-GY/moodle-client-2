import type fr from '../fr/errors.ts';
import type { Messages } from '../types.ts';

const en: Messages<typeof fr> = {
  code: {
    INVALID_CREDENTIALS: 'Incorrect username or password. Check your details and try again.',
    UNAUTHENTICATED: 'Your session has expired. Sign in again to continue.',
    FORBIDDEN: 'Your role doesn’t give you access to this feature.',
    MOODLE_REAUTH_REQUIRED: 'Your session has expired. Enter your password to resume syncing. Your pending changes are kept.',
    MOODLE_UNREACHABLE: 'Can’t reach Moodle right now. Check your internet connection and try again.',
    MOODLE_ERROR: 'Moodle returned an error. Try again in a moment.',
    VALIDATION_FAILED: 'Some information is invalid. Check the form.',
    TOO_MANY_ATTEMPTS: 'Too many sign-in attempts. Wait a few minutes before trying again.',
    CENTRAL_UNREACHABLE: 'Can’t reach the server right now. This action needs an internet connection. Try again later.',
    DEVICE_NOT_LINKED: 'This device is no longer linked to your account. Add your profile again to continue.',
    CALLS_UNAVAILABLE: 'Calls are not available on this server at the moment.',
    NOT_FOUND: 'This item can’t be found. It may have been deleted.',
    CONFLICT: 'This action is no longer possible: the item changed in the meantime. Refresh the page and try again.',
    RATE_LIMITED: 'Too many requests. Wait a moment before trying again.',
    INTERNAL: 'Something went wrong on the server. Try again in a moment.',
    NETWORK: 'Can’t reach the server. Check your internet connection and try again.',
    REGISTRATION_PENDING: 'Your teacher account application is being reviewed. You can sign in as soon as an administrator approves it.',
    REGISTRATION_REJECTED: 'Your teacher account application was refused.',
    REGISTRATION_CLOSED: 'Sign-up is closed for now.',
    ENROLMENT_CLOSED: 'This course is not accepting enrolment requests right now.',
    UNKNOWN: 'Something went wrong. Try again in a moment.',
  },
  login: {
    unreachableWithProfile: 'Can’t reach Moodle right now. You can continue offline with the data saved on this device.',
    offlineFirstLogin: 'You’re offline. The first sign-in needs the internet; after that the app works offline.',
    wrongLocalPassword: 'Incorrect password for this profile.',
    tooManyAttempts: 'Too many sign-in attempts. Wait a few minutes before trying again.',
    suspended: 'This account is suspended. Contact the platform administrators.',
    appAccessDisabled: 'Sign-in from the app isn’t enabled on Moodle. Contact the platform administrators.',
    passwordChangeRequired: 'You need to change your password on Moodle before signing in here.',
    openMoodle: 'Open Moodle',
    registrationRejectedReason: 'Your teacher account application was refused. Reason: {{reason}}',
  },
  unknownWithCode: 'Something went wrong. Try again in a moment. (code: {{code}})',
};
export default en;
