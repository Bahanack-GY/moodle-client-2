import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { ApiErrorCode, type ApiErrorBody } from '@mc/types';

const CODE_BY_STATUS: Record<number, ApiErrorCode> = {
  400: ApiErrorCode.VALIDATION_FAILED,
  401: ApiErrorCode.UNAUTHENTICATED,
  403: ApiErrorCode.FORBIDDEN,
  404: ApiErrorCode.NOT_FOUND,
  409: ApiErrorCode.CONFLICT,
  429: ApiErrorCode.RATE_LIMITED,
};

interface ReplyLike {
  status(code: number): ReplyLike;
  json(body: unknown): void;
}

/**
 * Every error leaves either tier as { statusCode, code, message, details? }:
 * clients act on `code`. Errors that already carry a code pass through;
 * framework errors (pipes, throttler, 404s) get one from their status; anything
 * unexpected becomes a generic 500 — never a stack trace.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('ApiExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<ReplyLike>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : { message: raw };
      const body: ApiErrorBody = {
        statusCode: status,
        code: typeof obj.code === 'string' ? obj.code : CODE_BY_STATUS[status] ?? (status >= 500 ? ApiErrorCode.INTERNAL : ApiErrorCode.VALIDATION_FAILED),
        message: Array.isArray(obj.message) ? 'Invalid request' : String(obj.message ?? exception.message),
        ...(Array.isArray(obj.details) ? { details: obj.details as string[] } : Array.isArray(obj.message) ? { details: obj.message as string[] } : {}),
      };
      res.status(status).json(body);
      return;
    }
    this.log.error('Unhandled error', exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json({ statusCode: 500, code: ApiErrorCode.INTERNAL, message: 'Unexpected server error' } satisfies ApiErrorBody);
  }
}
