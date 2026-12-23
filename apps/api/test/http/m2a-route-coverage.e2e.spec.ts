import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { HIDE_FROM_PLATFORM_ADMIN } from '../../src/core/access/access';
import {
  m2aRouteRows,
  m2bRouteRows,
  m2cRouteRows,
  m3aRouteRows,
  m3bRouteRows,
  m4RouteRows,
  m5RouteRows,
  m6RouteRows,
} from '../fixtures/rbac-matrix';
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

it('exposes exactly the M2a and patient EMR routes with the oracle permissions in Express and OpenAPI', () => {
  const prefix = '/api/v1/orgs/:orgId';
  const m2aPath =
    /\/orgs\/:orgId\/(?:doctors(?:\/:doctorId)?$|patients(?:\/|$)|insurance-policies(?:\/|$))/;
  const expected = [
    ...m2aRouteRows,
    ...m3aRouteRows.filter(({ row }) => row.includes(' /patients/')),
  ].map((row) => {
    const [method, path] = row.row.split(' ');
    const permission = 'routePermissions' in row ? row.routePermissions : row.permission;
    return { method, path: prefix + path, permission };
  });
  const controllers = collectControllerRoutes(app).filter(({ path }) => m2aPath.test(path));
  for (const { controller } of controllers)
    expect(Reflect.getMetadata(HIDE_FROM_PLATFORM_ADMIN, controller)).toBe(true);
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

it('exposes exactly the M2b routes with the oracle permissions in Express and OpenAPI', () => {
  const prefix = '/api/v1/orgs/:orgId';
  const m2bPath = /\/(?:availability-rules|availability-exceptions|slots)(?:\/|$)/;
  const expected = [
    ...m2bRouteRows.map(({ row, permission }) => {
      const [method, path] = row.split(' ');
      return { key: `${method} ${prefix}${path}`, permission };
    }),
    {
      key: 'GET /api/v1/portal/orgs/:slug/branches/:branchId/slots',
      permission: 'portal.appointment.read',
    },
  ].sort((a, b) => a.key.localeCompare(b.key));
  const controllers = collectControllerRoutes(app).filter(({ path }) => m2bPath.test(path));
  for (const { controller } of controllers)
    expect(Reflect.getMetadata(HIDE_FROM_PLATFORM_ADMIN, controller)).toBe(true);
  expect(
    controllers
      .map(({ method, path, permission }) => ({ key: `${method} ${path}`, permission }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  ).toEqual(expected);
  const { router } = app.getHttpAdapter().getInstance() as { router: { stack: ExpressLayer[] } };
  expect(
    collectMountedRoutes(router.stack)
      .map(({ key }) => key)
      .filter((key) => m2bPath.test(key))
      .sort(),
  ).toEqual(expected.map(({ key }) => key).sort());
  for (const { key } of expected) {
    const [method, path] = key.split(' ');
    expect(
      openapi.paths[path.replace(/:(\w+)/g, '{$1}')]?.[
        method.toLowerCase() as 'get' | 'post' | 'put' | 'delete'
      ],
    ).toBeDefined();
  }
});

it('documents the successful replacement and the branch-local effective date error', () => {
  const route = openapi.paths['/api/v1/orgs/{orgId}/doctors/{doctorId}/availability-rules'];
  expect(route?.put?.responses['204']).toBeDefined();
  expect(route?.put?.responses['422']).toMatchObject({
    description: expect.stringContaining('EFFECTIVE_DATE_IN_PAST'),
  });
});

it('exposes exactly the appointment routes with oracle permissions in Express and OpenAPI', () => {
  const prefix = '/api/v1/orgs/:orgId';
  const pathPattern = /\/(?:appointments|appointment-series)(?:\/|$)/;
  const expected = [
    ...[
      ...m2cRouteRows,
      ...m3aRouteRows.filter(({ row }) => row.includes(' /appointments/')),
      ...m3bRouteRows.filter(({ row }) => row.includes(' /appointments/')),
      { row: 'GET /appointments/:id/video-session', permission: 'telehealth.participate' },
    ].map(({ row, permission }) => {
      const [method, path] = row.split(' ');
      return { key: `${method} ${prefix}${path}`, permission };
    }),
    {
      key: 'GET /api/v1/portal/profiles/:patientId/appointments',
      permission: 'portal.appointment.read',
    },
    {
      key: 'POST /api/v1/portal/profiles/:patientId/appointments',
      permission: 'portal.appointment.book',
    },
    { key: 'POST /api/v1/portal/appointments/:id/cancel', permission: 'portal.appointment.cancel' },
  ].sort((a, b) => a.key.localeCompare(b.key));
  const routes = collectControllerRoutes(app).filter(({ path }) => pathPattern.test(path));
  for (const { controller } of routes)
    expect(Reflect.getMetadata(HIDE_FROM_PLATFORM_ADMIN, controller)).toBe(true);
  expect(
    routes
      .map(({ method, path, permission }) => ({ key: `${method} ${path}`, permission }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  ).toEqual(expected);
  const { router } = app.getHttpAdapter().getInstance() as { router: { stack: ExpressLayer[] } };
  expect(
    collectMountedRoutes(router.stack)
      .map(({ key }) => key)
      .filter((key) => pathPattern.test(key))
      .sort(),
  ).toEqual(expected.map(({ key }) => key).sort());
  for (const { key } of expected) {
    const [method, path] = key.split(' ');
    expect(
      openapi.paths[path.replace(/:(\w+)/g, '{$1}')]?.[method.toLowerCase() as 'get' | 'post'],
    ).toBeDefined();
  }
  expect(
    openapi.paths['/api/v1/orgs/{orgId}/appointment-series'].post?.responses['409'],
  ).toMatchObject({
    content: {
      'application/problem+json': {
        schema: { $ref: '#/components/schemas/SeriesConflictProblemDto' },
      },
    },
  });
});

it.each([...m4RouteRows, ...m5RouteRows, ...m6RouteRows])(
  'requires the matrix permission on $row',
  ({ row, permission }) => {
    const [method, segment] = row.split(' ');
    const path = (segment.startsWith('/portal/') ? '/api/v1' : '/api/v1/orgs/:orgId') + segment;
    const declared = collectControllerRoutes(app).filter(
      (r) => r.method === method && r.path === path,
    );
    expect(declared.map((r) => [r.permission, r.hidden, r.isPublic])).toEqual([
      [permission, true, false],
    ]);
    const { router } = app.getHttpAdapter().getInstance() as { router: { stack: ExpressLayer[] } };
    expect(collectMountedRoutes(router.stack).map((route) => route.key)).toContain(
      method + ' ' + path,
    );
    expect(
      openapi.paths[path.replace(/:(\w+)/g, '{$1}')]?.[
        method.toLowerCase() as 'get' | 'post' | 'patch' | 'delete'
      ],
    ).toBeDefined();
  },
);
