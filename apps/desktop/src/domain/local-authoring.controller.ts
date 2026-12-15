import { All, Controller, HttpException, Inject, Logger, Req, Res, UseInterceptors } from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { CurrentUser, MAX_SUBMISSION_FILE_BYTES, Roles } from '@mc/core';
import { ApiErrorCode, UserRole, type AuthUser } from '@mc/types';
import { CentralClient, CentralUnreachableError } from '../central/central-client.ts';
import { DeviceNotLinkedError, SyncEngine } from '../sync/sync-engine.service.ts';

interface RelayRequest {
  method: string;
  originalUrl: string;
  body?: unknown;
  files?: { fieldname: string; originalname: string; mimetype: string; buffer: Buffer }[];
}

interface RelayResponse {
  status(code: number): RelayResponse;
  json(body: unknown): void;
}

/**
 * Teacher authoring on the desktop (ADR-011). Online only: every
 * /authoring/* request is relayed to central with the profile's token and
 * central's answer is passed back as is. After a successful write the local
 * database is synced at once, so the new content shows without waiting for
 * the next cycle. Offline the answer is CENTRAL_UNREACHABLE (the UI disables
 * the actions before that).
 */
@Controller('authoring')
@Roles(UserRole.TEACHER, UserRole.ADMIN)
export class LocalAuthoringController {
  private readonly log = new Logger('LocalAuthoring');

  constructor(
    @Inject(CentralClient) private readonly central: CentralClient,
    @Inject(SyncEngine) private readonly sync: SyncEngine,
  ) {}

  @All('*path')
  @UseInterceptors(AnyFilesInterceptor({ limits: { fileSize: MAX_SUBMISSION_FILE_BYTES, files: 10 } }))
  async relay(@CurrentUser() user: AuthUser, @Req() req: RelayRequest, @Res() res: RelayResponse): Promise<void> {
    // The path after the API prefix, query string included (/api/v1/authoring/... -> /authoring/...).
    const path = req.originalUrl.slice(req.originalUrl.indexOf('/authoring'));
    const body = req.files?.length ? { form: toForm(req.body, req.files) } : hasBody(req.method) ? { json: req.body ?? {} } : undefined;
    let answer: { status: number; body: unknown };
    try {
      answer = await this.central.forward(req.method, path, await this.sync.centralAccessToken(user.id), body);
    } catch (err) {
      if (err instanceof DeviceNotLinkedError) {
        throw new HttpException({ statusCode: 409, code: ApiErrorCode.DEVICE_NOT_LINKED, message: 'This device is no longer linked to the account' }, 409);
      }
      if (err instanceof CentralUnreachableError) {
        throw new HttpException({ statusCode: 503, code: ApiErrorCode.CENTRAL_UNREACHABLE, message: 'Course editing needs a connection' }, 503);
      }
      throw err;
    }
    if (req.method !== 'GET' && answer.status < 300) {
      try {
        await this.sync.runNow(user.id);
      } catch (err) {
        this.log.warn(`Sync after authoring failed: ${(err as Error).message}`);
      }
    }
    res.status(answer.status).json(answer.body);
  }
}

function hasBody(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH';
}

function toForm(fields: unknown, files: NonNullable<RelayRequest['files']>): FormData {
  const form = new FormData();
  if (fields && typeof fields === 'object') {
    for (const [k, v] of Object.entries(fields as Record<string, unknown>)) if (typeof v === 'string') form.append(k, v);
  }
  for (const f of files) {
    // Multer decoded the name as latin1: send it on as UTF-8, like a browser does.
    form.append(f.fieldname, new Blob([new Uint8Array(f.buffer)], { type: f.mimetype || 'application/octet-stream' }), Buffer.from(f.originalname, 'latin1').toString('utf8'));
  }
  return form;
}
