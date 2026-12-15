import { All, Controller, HttpCode, HttpException, Inject, Post, Req, Res, UseGuards, UseInterceptors } from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentUser, Public } from '@mc/core';
import { ApiErrorCode, MAX_REGISTRATION_FILE_BYTES, type AuthUser } from '@mc/types';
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
 * Self-registration, enrolment requests and enrolment periods (ADR-013/014). Online
 * only, like authoring: requests are relayed to central and its answer is
 * passed back as is. The sign-up forms are public (no profile yet); the
 * catalogue and the requests use the profile's central session. Offline the
 * answer is CENTRAL_UNREACHABLE and the UI disables the controls.
 */
@Controller()
export class LocalRegistrationController {
  constructor(
    @Inject(CentralClient) private readonly central: CentralClient,
    @Inject(SyncEngine) private readonly sync: SyncEngine,
  ) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('registration/students')
  @HttpCode(201)
  async student(@Req() req: RelayRequest, @Res() res: RelayResponse): Promise<void> {
    await this.relay(req, res, '', { json: req.body ?? {} });
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('registration/teachers')
  @UseInterceptors(AnyFilesInterceptor({ limits: { fileSize: MAX_REGISTRATION_FILE_BYTES, files: 3 } }))
  async teacher(@Req() req: RelayRequest, @Res() res: RelayResponse): Promise<void> {
    await this.relay(req, res, '', { form: toForm(req.body, req.files ?? []) });
  }

  @All(['teaching/*path', 'catalogue/*path', 'enrolment-requests', 'enrolment-requests/*path', 'enrolment-windows', 'enrolment-windows/*path'])
  async signedIn(@CurrentUser() user: AuthUser, @Req() req: RelayRequest, @Res() res: RelayResponse): Promise<void> {
    let token: string;
    try {
      token = await this.sync.centralAccessToken(user.id);
    } catch (err) {
      throw relayError(err);
    }
    const write = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH';
    await this.relay(req, res, token, write ? { json: req.body ?? {} } : undefined);
  }

  private async relay(req: RelayRequest, res: RelayResponse, token: string, body?: { json?: unknown; form?: FormData }) {
    // The path after the API prefix, query string included.
    const path = req.originalUrl.slice(req.originalUrl.indexOf('/api/v1') + '/api/v1'.length);
    let answer: { status: number; body: unknown };
    try {
      answer = await this.central.forward(req.method, path, token, body);
    } catch (err) {
      throw relayError(err);
    }
    res.status(answer.status).json(answer.body);
  }
}

function relayError(err: unknown) {
  if (err instanceof DeviceNotLinkedError) {
    return new HttpException({ statusCode: 409, code: ApiErrorCode.DEVICE_NOT_LINKED, message: 'This device is no longer linked to the account' }, 409);
  }
  if (err instanceof CentralUnreachableError) {
    return new HttpException({ statusCode: 503, code: ApiErrorCode.CENTRAL_UNREACHABLE, message: 'This needs a connection to the server' }, 503);
  }
  return err;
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
