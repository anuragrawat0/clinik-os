import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadApiConfig } from '../../src/core/config/config';
import { logger } from '../../src/core/logging/logger';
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

  it('creates a private room, updates on an explicit duplicate, and mints a scoped token', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 200 }))
      .mockResolvedValueOnce(
        Response.json({ info: 'A room with that name already exists' }, { status: 400 }),
      )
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
      { url: 'https://api.daily.co/v1/rooms', body: room },
      { url: 'https://api.daily.co/v1/rooms', body: moved },
      {
        url: `https://api.daily.co/v1/rooms/${room.name}`,
        body: { privacy: 'private', properties: moved.properties },
      },
      { url: 'https://api.daily.co/v1/meeting-tokens', body: { properties: request } },
    ]);
    expect(token.roomUrl).toBe(`https://${domain}/${room.name}?t=fake.provider.signature`);
  });

  it('expires a private room using the room update endpoint and accepts a missing room', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }));
    const daily = new DailyClient('key-secret', domain, fetcher);
    const expired = { ...room, properties: { ...room.properties, nbf: 999, exp: 1000 } };
    await daily.updateRoom(expired);
    await daily.updateRoom(expired);
    expect(
      fetcher.mock.calls.map(([url, options]) => ({
        url,
        method: options?.method,
        body: JSON.parse(String(options?.body)),
      })),
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        url: `https://api.daily.co/v1/rooms/${room.name}`,
        method: 'POST',
        body: { privacy: 'private', properties: expired.properties },
      })),
    );
    expect(expired.properties).toMatchObject({
      nbf: 999,
      exp: 1000,
      eject_at_room_exp: true,
      enable_recording: false,
    });
  });

  it('allows a missing room during reschedule and logs only allowlisted failure diagnostics', async () => {
    const diagnostics = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const fetcher = vi
      .fn<typeof fetch>()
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
    const clock = new FakeClock(new Date(room.properties.nbf * 1000 - 1));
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

  it('allows fake mode only in development/test and requires a configured HTTPS room hostname with a key', () => {
    const config = { DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/clinik_test' };
    for (const NODE_ENV of ['development', 'test'])
      expect(loadApiConfig({ ...config, NODE_ENV }).DAILY_API_KEY).toBeUndefined();
    expect(() => loadApiConfig({ ...config, NODE_ENV: 'production' })).toThrow('DAILY_API_KEY');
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
      }).DAILY_DOMAIN,
    ).toBe(domain);
  });
});
