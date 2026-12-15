import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiExceptionFilter } from '@mc/core';
import { API_PREFIX, ApiErrorCode, type ApiErrorBody } from '@mc/types';
import { AppModule } from './app.module.ts';
import { APP_CONFIG } from './config/app-config.module.ts';
import type { AppConfig } from './config/configuration.ts';

const app = await NestFactory.create(AppModule);
const config = app.get<AppConfig>(APP_CONFIG);

// Behind a reverse proxy (deploy/: Caddy), take the client's address from
// X-Forwarded-For so per-IP rate limits apply per user, not to the proxy.
// Off unless set: without a proxy, clients could forge that header.
if (process.env.TRUST_PROXY) {
  app.getHttpAdapter().getInstance().set('trust proxy', process.env.TRUST_PROXY);
}

// Only the configured web origins may call the central API from a browser.
app.enableCors({ origin: config.webOrigins });
app.setGlobalPrefix(API_PREFIX);
// Reject unknown fields instead of silently passing them to services.
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    // Same error shape as every other API error: { statusCode, code, message, details }.
    exceptionFactory: (errors) => {
      const body: ApiErrorBody = {
        statusCode: 400,
        code: ApiErrorCode.VALIDATION_FAILED,
        message: 'Invalid request',
        details: errors.flatMap((e) => Object.values(e.constraints ?? {})),
      };
      return new BadRequestException(body);
    },
  }),
);
app.useGlobalFilters(new ApiExceptionFilter());
app.enableShutdownHooks();

await app.listen(config.port);
console.log(`[central] listening on http://localhost:${config.port}/${API_PREFIX}`);
