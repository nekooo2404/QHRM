import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: true,
    credentials: true,
  });
  const port = Number(process.env.PORT ?? 4100);
  await app.listen(port);
  console.log(
    `🚀 QHrm Modular Monolith API (PostgreSQL + RLS) listening on http://localhost:${port} (SSO_MODE=${process.env.SSO_MODE ?? 'local'})`,
  );
}

bootstrap();
