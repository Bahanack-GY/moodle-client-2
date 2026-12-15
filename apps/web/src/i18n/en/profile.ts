import type fr from '../fr/profile.ts';
import type { Messages } from '../types.ts';

const en: Messages<typeof fr> = {
  title: 'My profile',
  subtitle: 'Information from your Moodle account.',
  identity: 'Identity',
  fullName: 'Full name',
  role: 'Role',
  username: 'Username',
  readOnly: 'This information is changed on Moodle.',
  openMoodle: 'Open my Moodle profile',
  newTab: '(opens in a new tab)',
  device: 'This device',
  deviceWeb: 'Web browser',
  deviceDesktop: 'Desktop app',
  client: 'App',
  settingsLink: 'Settings',
  settingsHint: 'Theme, language, sync and storage.',
};
export default en;
