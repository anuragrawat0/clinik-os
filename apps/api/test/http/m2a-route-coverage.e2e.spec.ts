import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { m2aRouteRows } from '../fixtures/rbac-matrix';
import {
  collectControllerRoutes,
  collectMountedRoutes,
  type ExpressLayer,
} from '../helpers/express-routes';

let app: INestApplication;
let openapi: OpenAPIObject;
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://clinic_app:test@127.0.0.1:1/none';
  const { AppModule } = await import('../../src/app.module');
  const { DATABASE } = await import('../../src/core/db/database.module');
  const { configureHttpApp } = await import('../../src/http-app');
  const testing = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue({ check: async () => undefined })
    .compile();
  app = testing.createNestApplication();
  openapi = configureHttpApp(app);
  await app.init();
});
afterAll(async () => {
  await app?.close();
});

it('exposes exactly the M2a routes with the oracle permissions in Express and OpenAPI', () => {
  const prefix = '/api/v1/orgs/:orgId';
  const m2aPath = /\/orgs\/:orgId\/(?:doctors|patients|insurance-policies)(?:\/|$)/;
  const expected = m2aRouteRows.map(({ row, permission }) => {
    const [method, path] = row.split(' ');
    return { method, path: prefix + path, permission };
  });
  const controllers = collectControllerRoutes(app).filter(({ path }) => m2aPath.test(path));
  const key = ({ method, path }: { method: string; path: string }) => method + ' ' + path;
  const byKey = <T extends { method: string; path: string }>(routes: T[]) =>
    routes.sort((a, b) => key(a).localeCompare(key(b)));
  expect(
    byKey(controllers.map(({ method, path, permission }) => ({ method, path, permission }))),
  ).toEqual(byKey(expected));
  const { router } = app.getHttpAdapter().getInstance() as { router: { stack: ExpressLayer[] } };
  expect(
    collectMountedRoutes(router.stack)
      .map((route) => route.key)
      .filter((route) => m2aPath.test(route))
      .sort(),
  ).toEqual(expected.map(key).sort());
  for (const { method, path } of expected) {
    const openapiPath = path.replace(/:(\w+)/g, '{$1}');
    expect(
      openapi.paths[openapiPath]?.[method.toLowerCase() as 'get' | 'post' | 'patch'],
    ).toBeDefined();
  }
  const create = openapi.paths['/api/v1/orgs/{orgId}/patients'].post;
  expect(create?.responses['409']).toMatchObject({
    content: {
      'application/problem+json': { schema: { $ref: '#/components/schemas/DuplicateProblemDto' } },
    },
  });
});
