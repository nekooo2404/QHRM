import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

async function bootstrap() {
  if (process.env.NODE_ENV === 'production' && (process.env.SSO_MODE ?? 'local') !== 'live') {
    throw new Error(
      'Refusing to start in production with SSO_MODE!=live. Configure Keycloak OIDC JWKS before deploying.',
    );
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  // HTTP Security Headers (Helmet) + Strict Body Upload Limit (15MB accommodates 10MB base64 file)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.useBodyParser('json', { limit: '15mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '15mb' });

  const allowedOrigins = (
    process.env.CORS_ORIGINS ?? 'http://localhost:3100,http://127.0.0.1:3100'
  )
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`CORS blocked origin: ${origin}`), false);
    },
    credentials: true,
    exposedHeaders: ['Content-Disposition', 'X-Document-Total-Pages', 'X-Document-Renderer'],
  });

  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 4100);
  await app.listen(port);
  console.log(
    `🚀 QHrm Modular Monolith API (PostgreSQL RLS + Vault KMS + BullMQ) listening on http://localhost:${port} (SSO_MODE=${process.env.SSO_MODE ?? 'local'}, NODE_ENV=${process.env.NODE_ENV ?? 'development'})`,
  );
}

bootstrap();
