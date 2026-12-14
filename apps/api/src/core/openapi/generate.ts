import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { logger, PinoNestLogger } from '../logging/logger';

async function generateOpenApi(): Promise<void> {
  process.env.NODE_ENV ??= 'test';
  process.env.DATABASE_URL ??= 'postgresql://clinic_app:local@127.0.0.1:5432/clinik_os';
  // Use the same loader as NestFactory so DI tokens retain their identity under tsx.
  const load = createRequire(__filename);
  const { NestFactory } = load('@nestjs/core') as typeof import('@nestjs/core');
  const { AppModule } = load('../../app.module') as typeof import('../../app.module');
  const { configureHttpApp } = load('../../http-app') as typeof import('../../http-app');
  const app = await NestFactory.create(AppModule, {
    abortOnError: false,
    logger: new PinoNestLogger(),
  });
  const document = configureHttpApp(app);
  const destination = resolve(process.cwd(), 'openapi', 'openapi.json');
  await mkdir(resolve(process.cwd(), 'openapi'), { recursive: true });
  await writeFile(destination, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  await app.close();
  logger.info({ destination }, 'OpenAPI snapshot generated');
}

generateOpenApi().catch((error: unknown) => {
  logger.fatal(
    { errorName: error instanceof Error ? error.name : 'UnknownError' },
    'OpenAPI generation failed',
  );
  process.exitCode = 1;
});
