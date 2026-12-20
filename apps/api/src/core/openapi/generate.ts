import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { apiConfigFields } from '../config/config';
import { logger, PinoNestLogger } from '../logging/logger';
import {
  logStartupFailure,
  storageConfigFields,
  type StartupStep,
} from '../logging/startup-failure';

/**
 * The snapshot describes routes only, so it needs no configuration. Ignore whatever the terminal
 * exports: a stray production mode, half a key pair or a storage origin must not affect the build.
 */
function fixConfiguration(): void {
  for (const field of [...apiConfigFields, ...storageConfigFields]) delete process.env[field];
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://clinic_app:local@127.0.0.1:5432/clinik_os';
}

async function generateOpenApi(): Promise<void> {
  let step: StartupStep = 'nest.create';
  try {
    fixConfiguration();
    // Use the same loader as NestFactory so DI tokens retain their identity under tsx.
    const load = createRequire(__filename);
    const { NestFactory } = load('@nestjs/core') as typeof import('@nestjs/core');
    const { AppModule } = load('../../app.module') as typeof import('../../app.module');
    const { configureHttpApp } = load('../../http-app') as typeof import('../../http-app');
    const app = await NestFactory.create(AppModule, {
      abortOnError: false,
      logger: new PinoNestLogger(),
    });
    step = 'http.configure';
    const document = configureHttpApp(app);
    step = 'openapi.write';
    const destination = resolve(process.cwd(), 'openapi', 'openapi.json');
    await mkdir(resolve(process.cwd(), 'openapi'), { recursive: true });
    await writeFile(destination, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
    await app.close();
    logger.info({ destination }, 'OpenAPI snapshot generated');
  } catch (error: unknown) {
    logStartupFailure(logger, step, error, 'OpenAPI generation failed');
    process.exitCode = 1;
  }
}

void generateOpenApi();
