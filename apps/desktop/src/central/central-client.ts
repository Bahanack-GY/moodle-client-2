import type {
  ApiErrorBody,
  AuthUser,
  DeviceRegisterResponse,
  LoginResponse,
  PublicConfigDto,
  QuizAttemptDto,
  RealtimeTokenDto,
  SyncChange,
  SyncPullResponse,
  SyncPushResponse,
} from '@mc/types';

/** The central server could not be reached (offline, timeout, 5xx). Normal on this app's networks. */
export class CentralUnreachableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CentralUnreachableError';
  }
}

/** The central server answered with an API error. */
export class CentralApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The central error's `details` (e.g. a refusal reason, ADR-013). */
    readonly details?: string[],
  ) {
    super(message);
    this.name = 'CentralApiError';
  }
}

/** HTTP client for the central API, used by the desktop's local backend. */
export class CentralClient {
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 20_000,
  ) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  /** Active reachability probe (ADR-004): true only if central answers /health. */
  async isReachable(timeoutMs = 4_000): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Announcement banner etc. Short timeout: the login page waits on it. */
  publicConfig() {
    return this.request<PublicConfigDto>('GET', '/config/public', { timeoutMs: 4_000 });
  }

  login(username: string, password: string) {
    return this.request<LoginResponse>('POST', '/auth/login', { body: { username, password } });
  }

  registerDevice(accessToken: string, name: string) {
    return this.request<DeviceRegisterResponse>('POST', '/auth/devices', { token: accessToken, body: { name } });
  }

  exchangeDeviceToken(deviceToken: string) {
    return this.request<LoginResponse>('POST', '/auth/devices/token', { body: { deviceToken } });
  }

  reconnectMoodle(accessToken: string, password: string) {
    return this.request<AuthUser>('POST', '/auth/moodle/reconnect', { token: accessToken, body: { password } });
  }

  /** Online: start/resume a quiz attempt and download its pages (central does the Moodle part). */
  prepareQuizAttempt(accessToken: string, quizId: string) {
    return this.request<QuizAttemptDto>('POST', `/quizzes/${quizId}/attempts`, { token: accessToken, timeoutMs: 120_000 });
  }

  realtimeToken(accessToken: string) {
    return this.request<RealtimeTokenDto>('GET', '/chat/realtime-token', { token: accessToken, timeoutMs: 5_000 });
  }

  pull(accessToken: string, since: Date | null) {
    const q = since ? `?since=${encodeURIComponent(since.toISOString())}` : '';
    return this.request<SyncPullResponse>('GET', `/sync/pull${q}`, { token: accessToken, timeoutMs: 120_000 });
  }

  push(accessToken: string, changes: SyncChange[]) {
    return this.request<SyncPushResponse>('POST', '/sync/push', { token: accessToken, body: { changes }, timeoutMs: 120_000 });
  }

  /** Step 1 of pushing a submission with files: upload one file's bytes (idempotent by id). */
  async uploadSubmissionFile(accessToken: string, f: { id: string; filename: string; mimeType: string | null; data: Uint8Array }): Promise<void> {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(f.data)], { type: f.mimeType ?? 'application/octet-stream' }), f.filename);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/sync/uploads/${f.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
        signal: AbortSignal.timeout(300_000),
      });
    } catch (err) {
      throw new CentralUnreachableError('Central server unreachable', { cause: err });
    }
    if (res.status >= 500) throw new CentralUnreachableError(`Central server error (HTTP ${res.status})`);
    if (!res.ok) throw new CentralApiError(res.status, `HTTP_${res.status}`, await res.text());
  }

  /** Raw file bytes through central (central holds the Moodle token). */
  async fileContent(accessToken: string, fileId: string): Promise<Buffer> {
    const res = await this.send('GET', `/files/${fileId}/content`, { token: accessToken, timeoutMs: 300_000 });
    return Buffer.from(await res.arrayBuffer());
  }

  /**
   * Online-only features relayed as they are (calls, ADR-010): same method,
   * path and JSON body, with the profile's central token. Short timeout: a
   * call can't wait.
   */
  relay<T>(method: 'GET' | 'POST', path: string, accessToken: string, body?: unknown): Promise<T> {
    return this.request<T>(method, path, { token: accessToken, body, timeoutMs: 10_000 });
  }

  /**
   * Teacher authoring (ADR-011): any method, JSON or multipart body, and the
   * central answer passed back as is (status + JSON body, including error
   * details). Only a network failure throws CentralUnreachableError.
   */
  async forward(method: string, path: string, accessToken: string, body?: { json?: unknown; form?: FormData }): Promise<{ status: number; body: unknown }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          // Public routes (sign-up, ADR-013) are forwarded without a session.
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          ...(body?.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body?.form ?? (body?.json !== undefined ? JSON.stringify(body.json) : undefined),
        signal: AbortSignal.timeout(body?.form ? 300_000 : 120_000),
      });
    } catch (err) {
      throw new CentralUnreachableError('Central server unreachable', { cause: err });
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { statusCode: res.status, code: 'HTTP_' + res.status, message: res.statusText };
    }
    return { status: res.status, body: parsed };
  }

  /** A file shared in a conversation (ADR-010): central stores it and adds the 'file' message. */
  async uploadChatFile<T>(accessToken: string, f: { recipientMoodleUserId: number; filename: string; mimeType: string | null; data: Uint8Array }): Promise<T> {
    const form = new FormData();
    form.set('recipientMoodleUserId', String(f.recipientMoodleUserId));
    form.set('file', new Blob([new Uint8Array(f.data)], { type: f.mimeType ?? 'application/octet-stream' }), f.filename);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/chat/files`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
        signal: AbortSignal.timeout(300_000),
      });
    } catch (err) {
      throw new CentralUnreachableError('Central server unreachable', { cause: err });
    }
    if (res.status >= 500) throw new CentralUnreachableError(`Central server error (HTTP ${res.status})`);
    const text = await res.text();
    if (!res.ok) {
      let body: Partial<ApiErrorBody> = {};
      try {
        body = JSON.parse(text) as ApiErrorBody;
      } catch {
        /* non-JSON error */
      }
      throw new CentralApiError(res.status, String(body.code ?? 'HTTP_' + res.status), String(body.message ?? res.statusText));
    }
    return JSON.parse(text) as T;
  }

  /** Bytes of a file shared in a conversation, with its headers. */
  async chatFileContent(accessToken: string, fileId: string): Promise<{ data: Buffer; contentType: string | null; disposition: string | null }> {
    const res = await this.send('GET', `/chat/files/${fileId}/content`, { token: accessToken, timeoutMs: 300_000 });
    return { data: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type'), disposition: res.headers.get('content-disposition') };
  }

  private async request<T>(method: string, path: string, opts: { token?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
    const res = await this.send(method, path, opts);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  private async send(method: string, path: string, opts: { token?: string; body?: unknown; timeoutMs?: number }): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: {
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(opts.timeoutMs ?? this.timeoutMs),
      });
    } catch (err) {
      throw new CentralUnreachableError('Central server unreachable', { cause: err });
    }
    if (res.status >= 500 && res.status !== 503) throw new CentralUnreachableError(`Central server error (HTTP ${res.status})`);
    if (!res.ok) {
      let body: Partial<ApiErrorBody> = {};
      try {
        body = (await res.json()) as ApiErrorBody;
      } catch {
        /* non-JSON error */
      }
      throw new CentralApiError(res.status, String(body.code ?? 'HTTP_' + res.status), String(body.message ?? res.statusText), Array.isArray(body.details) ? body.details : undefined);
    }
    return res;
  }
}
