import 'reflect-metadata';
import { createRequire } from 'node:module';
import { loadWorkerConfig } from './core/config/config';
import { logger, PinoNestLogger } from './core/logging/logger';
import { logWorkerStartupFailure, type StartupStep } from './core/logging/startup-failure';

async function bootstrap(): Promise<void> {
  let step: StartupStep = 'config.load';
  try {
    loadWorkerConfig();
    step = 'nest.create';
    // The jobs module reads the configuration on import, so load it after the check above.
    const load = createRequire(__filename);
    const { NestFactory } = load('@nestjs/core') as typeof import('@nestjs/core');
    const { WorkerModule } = load('./worker.module') as typeof import('./worker.module');
    const app = await NestFactory.createApplicationContext(WorkerModule, {
      abortOnError: false,
      logger: new PinoNestLogger(),
    });
    app.enableShutdownHooks();
  } catch (error: unknown) {
    logWorkerStartupFailure(logger, step, error);
    process.exitCode = 1;
  }
}

void bootstrap();
