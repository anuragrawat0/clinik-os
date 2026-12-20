import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadApiConfig } from '../../src/core/config/config';
import { logger } from '../../src/core/logging/logger';
import { logApiStartupFailure } from '../../src/core/logging/startup-failure';
import {
  DailyClient,
  FakeDailyClient,
  type DailyRoom,
  type DailyToken,
} from '../../src/modules/telehealth/daily';
import { FakeClock } from '../helpers/fake-clock';

const room: DailyRoom = {
  name: '2d299e367e324e6e96b3d868cd09c88e',
  privacy: 'private',
  properties: {
    nbf: 1000,
    exp: 2000,
    eject_at_room_exp: true,
    enable_recording: false,
    enable_screenshare: false,
    enable_chat: false,
  },
};
const request: DailyToken = {
  room_name: room.name,
  exp: 1999,
  eject_at_token_exp: true,
  is_owner: false,
  user_name: 'Patient',
};
const domain = 'fixture.daily.co';

describe('Daily integration contract', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates a private room on a missing update, then updates existing rooms directly', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({}, { status: 200 }))
      .mockResolvedValueOnce(Response.json({}, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ token: 'fake.provider.signature' }));
    const daily = new DailyClient('key-secret', domain, fetcher);
    await daily.ensureRoom(room);
    const moved = { ...room, properties: { ...room.properties, nbf: 1200, exp: 2300 } };
    await daily.ensureRoom(moved);
    const token = await daily.issueToken(request);
    const calls = fetcher.mock.calls.map(([url, options]) => ({
      url,
      body: JSON.parse(String(options?.body)),
    }));
    expect(calls[0].body.properties.enable_recording).toBe(false);
    expect(calls).toEqual([
      {
        url: `https://api.daily.co/v1/rooms/${room.name}`,
        body: { privacy: 'private', properties: room.properties },
      },
      { url: 'https://api.daily.co/v1/rooms', body: room },
      {
        url: `https://api.daily.co/v1/rooms/${room.name}`,
        body: { privacy: 'private', properties: moved.properties },
      },
      { url: 'https://api.daily.co/v1/meeting-tokens', body: { properties: request } },
    ]);
    expect(token.roomUrl).toBe(`https://${domain}/${room.name}?t=fake.provider.signature`);
  });

  it('retries the update when another join creates the room concurrently', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ info: 'Room already exists' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({}));
    await new DailyClient('key-secret', domain, fetcher).ensureRoom(room);
    const endpoint = 'https://api.daily.co/v1/rooms';
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      `${endpoint}/${room.name}`,
      endpoint,
      `${endpoint}/${room.name}`,
    ]);
  });

  it('deletes the room without a body and accepts a missing room', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }));
    const daily = new DailyClient('key-secret', domain, fetcher);
    await daily.deleteRoom(room.name);
    await daily.deleteRoom(room.name);
    expect(
      fetcher.mock.calls.map(([url, options]) => ({
        url,
        method: options?.method,
        body: options?.body,
      })),
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        url: `https://api.daily.co/v1/rooms/${room.name}`,
        method: 'DELETE',
        body: undefined,
      })),
    );
  });

  it('allows a missing room during reschedule and logs only allowlisted failure diagnostics', async () => {
    const diagnostics = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ info: 'private response sentinel' }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ info: 'private response sentinel' }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ info: 'private response sentinel' }, { status: 502 }))
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            }),
          ),
      );
    const daily = new DailyClient('key-secret', domain, fetcher, 20);
    await daily.updateRoom(room);
    await expect(daily.ensureRoom(room)).rejects.toMatchObject({
      response: { code: 'DAILY_UNAVAILABLE' },
      status: 503,
    });
    await expect(daily.issueToken(request)).rejects.toMatchObject({
      response: { code: 'DAILY_UNAVAILABLE' },
      status: 503,
    });
    expect(diagnostics.mock.calls).toEqual([
      [
        { step: 'create-room', httpStatus: 502, errorName: 'HttpError' },
        'Video provider request failed',
      ],
      [
        { step: 'mint-token', httpStatus: undefined, errorName: 'TimeoutError' },
        'Video provider request failed',
      ],
    ]);
  });

  it('enforces fake token room binding, not-before and expiry', async () => {
    const clock = new FakeClock(new Date(999_999));
    const daily = new FakeDailyClient(clock);
    await daily.ensureRoom(room);
    await daily.ensureRoom({ ...room, name: 'other' });
    const token = daily.mint(request);
    expect(daily.accepts(token, room.name)).toBe(false);
    clock.advance(1);
    expect(daily.accepts(token, room.name)).toBe(true);
    expect(daily.accepts(token, 'other')).toBe(false);
    expect(() => daily.mint({ ...request, exp: room.properties.exp + 1 })).toThrow();
    clock.set(new Date(request.exp * 1000));
    expect(daily.accepts(token, room.name)).toBe(false);
  });

  it('rejects a past exp on creation and update without replacing the existing room', async () => {
    const daily = new FakeDailyClient(new FakeClock(new Date(1_000_000)));
    const { exp, ...properties } = room.properties;
    const open = { ...room, properties: { ...properties, nbf: undefined, exp } };
    const past = { ...open, properties: { ...open.properties, exp: 1000 } };
    await expect(daily.ensureRoom(past)).rejects.toMatchObject({ status: 503 });
    await daily.ensureRoom(open);
    const token = daily.mint(request);
    await expect(daily.updateRoom(past)).rejects.toMatchObject({ status: 503 });
    expect(daily.accepts(token, room.name)).toBe(true);
  });

  it('rejects a non-future nbf and unknown-room tokens, and treats repeated deletion as success', async () => {
    const daily = new FakeDailyClient(new FakeClock(new Date(1_000_000)));
    await expect(daily.ensureRoom(room)).rejects.toMatchObject({ status: 503 });
    await expect(daily.issueToken(request)).rejects.toMatchObject({ status: 503 });
    await daily.ensureRoom({ ...room, properties: { ...room.properties, nbf: undefined } });
    const token = daily.mint(request);
    await expect(daily.updateRoom(room)).rejects.toMatchObject({ status: 503 });
    await daily.deleteRoom(room.name);
    await daily.deleteRoom(room.name);
    expect(daily.accepts(token, room.name)).toBe(false);
    await expect(daily.issueToken(request)).rejects.toMatchObject({ status: 503 });
  });

  it('supports explicit fake mode and requires a configured hostname and key in real mode', () => {
    const config = { DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/clinik_test' };
    for (const NODE_ENV of ['development', 'test'])
      expect(loadApiConfig({ ...config, NODE_ENV }).DAILY_API_KEY).toBeUndefined();
    expect(() => loadApiConfig({ ...config, NODE_ENV: 'production' })).toThrow('DAILY_API_KEY');
    expect(() => loadApiConfig({ ...config, DAILY_MODE: 'real' })).toThrow('DAILY_API_KEY');
    expect(() =>
      loadApiConfig({
        ...config,
        NODE_ENV: 'production',
        DAILY_MODE: 'fake',
        DAILY_DOMAIN: 'stale invalid host',
        DAILY_API_KEY: 'stale-key',
      }),
    ).toThrow('DAILY_MODE');
    const fake = loadApiConfig({
      ...config,
      DAILY_MODE: 'fake',
      DAILY_DOMAIN: domain,
      DAILY_API_KEY: 'stale-key',
    });
    expect(fake.DAILY_DOMAIN).toBeUndefined();
    expect(fake.DAILY_API_KEY).toBeUndefined();
    expect(() => loadApiConfig({ ...config, DAILY_API_KEY: 'key-secret' })).toThrow('DAILY_DOMAIN');
    expect(() =>
      loadApiConfig({
        ...config,
        DAILY_API_KEY: 'key-secret',
        DAILY_DOMAIN: 'https://bad-domain.example',
      }),
    ).toThrow('DAILY_DOMAIN');
    expect(
      loadApiConfig({
        ...config,
        NODE_ENV: 'production',
        DAILY_API_KEY: 'key-secret',
        DAILY_DOMAIN: domain,
        STRIPE_SECRET_KEY: 'sk_test_fixture',
        STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
      }).DAILY_DOMAIN,
    ).toBe(domain);
  });

  it('loads the host template directly in fake mode without Daily credentials', () => {
    const env = parseEnv(
      readFileSync(new URL('../../../../.env.host.example', import.meta.url), 'utf8'),
    );
    const config = loadApiConfig({ ...env, NODE_ENV: 'development' });
    expect(config.DAILY_MODE).toBe('fake');
    expect(config.DAILY_API_KEY).toBeUndefined();
    expect(config.DAILY_DOMAIN).toBeUndefined();
  });

  it('reports production fake startup failure with the field name only', () => {
    const fatal = vi.fn();
    expect(() => {
      try {
        loadApiConfig({
          NODE_ENV: 'production',
          DAILY_MODE: 'fake',
          DAILY_API_KEY: 'private-key',
          DAILY_DOMAIN: 'private.daily.co',
          STRIPE_SECRET_KEY: 'sk_test_fixture',
          STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
          DATABASE_URL: 'postgresql://user:secret@127.0.0.1/db',
        });
      } catch (error) {
        logApiStartupFailure({ fatal }, 'config.load', error);
        throw error;
      }
    }).toThrow('DAILY_MODE');
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'config.load',
          errorClass: 'ZodError',
          code: null,
          systemCode: null,
          configFields: ['DAILY_MODE'],
        },
        'API startup failed',
      ],
    ]);
  });

  it('preserves a future nbf when an update omits it and rejects null', async () => {
    const clock = new FakeClock(new Date(250_000));
    const daily = new FakeDailyClient(clock);
    await daily.ensureRoom(room);
    const token = daily.mint(request);
    await daily.updateRoom({ ...room, properties: { ...room.properties, nbf: undefined } });
    expect(daily.accepts(token, room.name)).toBe(false);
    await expect(
      daily.updateRoom({ ...room, properties: { ...room.properties, nbf: null } }),
    ).rejects.toMatchObject({ status: 503 });
    clock.set(new Date(1_000_000));
    expect(daily.accepts(token, room.name)).toBe(true);
  });
});
