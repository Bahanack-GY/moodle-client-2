/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Moodle base URL for "Mot de passe oublié ?" / "Ouvrir mon profil Moodle". Never displayed. */
  readonly VITE_MOODLE_URL?: string;
  /**
   * Which API endpoints the mock layer (src/mocks) answers. Comma-separated:
   * `all`, `none`, group names (health, auth, profiles, sync, courses, files,
   * assignments, grades, calendar, chat) or single endpoints
   * ("GET /courses"). Prefix with `-` to exclude. Default in dev: `all`.
   * Example, real auth + courses, the rest mocked: `all,-auth,-courses,-health`.
   */
  readonly VITE_MOCK_API?: string;
}

/** Injected by the Electron preload (apps/desktop/src/preload.cts). Absent in a browser. */
interface Window {
  mc?: {
    client: 'desktop';
    apiBase: string;
  };
}
