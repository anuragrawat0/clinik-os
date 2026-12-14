import { randomBytes } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { Clock } from '../../core/clock/clock';
import { logger } from '../../core/logging/logger';

export interface DailyRoom {
  name: string;
  privacy: 'private';
  properties: {
    nbf?: number | null;
    exp: number;
    eject_at_room_exp: true;
    enable_recording: false;
    enable_screenshare: false;
    enable_chat: false;
  };
}

export type RoomProvision = DailyRoom & {
  provisionMissing?: (create: () => Promise<void>, update: () => Promise<boolean>) => Promise<void>;
};

export interface DailyToken {
  room_name: string;
  exp: number;
  eject_at_token_exp: true;
  is_owner: boolean;
  user_name: 'Doctor' | 'Patient';
}

export interface VideoProvider {
  readonly mode: 'daily' | 'fake';
  ensureRoom(room: RoomProvision): Promise<void>;
  updateRoom(room: DailyRoom): Promise<void>;
  deleteRoom(name: string): Promise<void>;
  issueToken(input: DailyToken): Promise<{ roomUrl: string | null }>;
}

export const DAILY = Symbol('DAILY');

type Step = 'create-room' | 'update-room' | 'delete-room' | 'mint-token';

class DailyFailure extends HttpException {
  constructor(step: Step, httpStatus: number | undefined, errorName: string) {
    super({ code: 'DAILY_UNAVAILABLE' }, 503);
    logger.warn({ step, httpStatus, errorName }, 'Video provider request failed');
  }
}

export class DailyClient implements VideoProvider {
  readonly mode = 'daily';

  constructor(
    private readonly apiKey: string,
    private readonly domain: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly timeoutMs = 5000,
  ) {}

  private async request(
    step: Step,
    path: string,
    body: object | undefined,
    allowMissing = false,
  ): Promise<unknown> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    let httpStatus: number | undefined;
    try {
      const response = await this.fetcher(`https://api.daily.co/v1/${path}`, {
        method: step === 'delete-room' ? 'DELETE' : 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body && JSON.stringify(body),
        signal,
        redirect: 'error',
      });
      httpStatus = response.status;
      if (allowMissing && httpStatus === 404) {
        await response.body?.cancel();
        return 'missing';
      }
      if (step === 'create-room' && (httpStatus === 400 || httpStatus === 409)) {
        const error: unknown = await response.json().catch((error: unknown) => {
          if (signal.aborted) throw error;
          return null;
        });
        if (
          error &&
          typeof error === 'object' &&
          'info' in error &&
          typeof error.info === 'string' &&
          /already exists/i.test(error.info)
        )
          return 'exists';
      }
      if (!response.ok) {
        if (!response.bodyUsed) await response.body?.cancel();
        throw new DailyFailure(step, httpStatus, 'HttpError');
      }
      if (step === 'mint-token') return await response.json();
      await response.body?.cancel();
      return undefined;
    } catch (error) {
      if (error instanceof DailyFailure) throw error;
      const name = signal.aborted
        ? 'TimeoutError'
        : error instanceof SyntaxError
          ? 'SyntaxError'
          : 'NetworkError';
      throw new DailyFailure(step, httpStatus, name);
    }
  }

  async ensureRoom({ provisionMissing, ...room }: RoomProvision): Promise<void> {
    const update = async () => (await this.writeRoom(room, true)) !== 'missing';
    if (await update()) return;
    const create = async () => {
      if ((await this.request('create-room', 'rooms', room)) === 'exists')
        await this.writeRoom(room, false);
    };
    if (provisionMissing) await provisionMissing(create, update);
    else await create();
  }

  async updateRoom(room: DailyRoom): Promise<void> {
    await this.writeRoom(room, true);
  }

  private writeRoom(room: DailyRoom, allowMissing: boolean) {
    return this.request(
      'update-room',
      `rooms/${room.name}`,
      {
        privacy: room.privacy,
        properties: room.properties,
      },
      allowMissing,
    );
  }

  async deleteRoom(name: string): Promise<void> {
    await this.request('delete-room', `rooms/${name}`, undefined, true);
  }

  async issueToken(input: DailyToken): Promise<{ roomUrl: string }> {
    const response = await this.request('mint-token', 'meeting-tokens', { properties: input });
    if (
      !response ||
      typeof response !== 'object' ||
      !('token' in response) ||
      typeof response.token !== 'string' ||
      !/^[\w.-]+$/.test(response.token)
    ) {
      throw new DailyFailure('mint-token', 200, 'InvalidResponse');
    }
    const url = new URL(`https://${this.domain}/${input.room_name}`);
    url.searchParams.set('t', response.token);
    return { roomUrl: url.href };
  }
}

export class FakeDailyClient implements VideoProvider {
  readonly mode = 'fake';
  readonly calls: (
    | { step: 'ensure' | 'update'; room: DailyRoom }
    | { step: 'delete'; name: string }
    | { step: 'token'; input: DailyToken }
  )[] = [];
  private readonly rooms = new Map<string, DailyRoom>();
  private readonly tokens = new Map<string, DailyToken>();
  private lastToken: string | undefined;

  constructor(private readonly clock: Clock) {}

  async ensureRoom({ provisionMissing, ...room }: RoomProvision): Promise<void> {
    this.calls.push({ step: 'ensure', room });
    const update = async () => this.saveUpdate(room);
    if (this.saveUpdate(room)) return;
    const create = async () => {
      this.checkWindow(room, 'create-room');
      this.rooms.set(room.name, room);
    };
    if (provisionMissing) await provisionMissing(create, update);
    else await create();
  }

  async updateRoom(room: DailyRoom): Promise<void> {
    this.calls.push({ step: 'update', room });
    this.saveUpdate(room);
  }

  private saveUpdate(room: DailyRoom): boolean {
    const previous = this.rooms.get(room.name);
    if (!previous) return false;
    this.checkWindow(room, 'update-room');
    const { nbf, ...properties } = room.properties;
    this.rooms.set(room.name, {
      ...room,
      properties: { ...previous.properties, ...properties, ...(nbf === undefined ? {} : { nbf }) },
    });
    return true;
  }

  async deleteRoom(name: string): Promise<void> {
    this.calls.push({ step: 'delete', name });
    this.rooms.delete(name);
  }

  private checkWindow({ properties: { nbf, exp } }: DailyRoom, step: Step) {
    const now = Math.floor(this.clock.now().getTime() / 1000);
    if (exp <= now || nbf === null || (nbf !== undefined && (nbf <= now || nbf >= exp)))
      throw new DailyFailure(step, 400, 'InvalidRoomWindow');
  }

  mint(input: DailyToken): string {
    const room = this.rooms.get(input.room_name);
    if (!room) throw new DailyFailure('mint-token', 404, 'RoomNotFound');
    if (input.exp > room.properties.exp || input.exp * 1000 <= this.clock.now().getTime())
      throw new DailyFailure('mint-token', undefined, 'InvalidRoomWindow');
    const token = randomBytes(32).toString('base64url');
    this.tokens.set(token, input);
    return token;
  }

  accepts(token: string, roomName: string): boolean {
    const input = this.tokens.get(token);
    const room = this.rooms.get(roomName);
    const now = this.clock.now().getTime();
    return (
      !!room &&
      input?.room_name === roomName &&
      (room.properties.nbf === undefined || now >= (room.properties.nbf ?? Infinity) * 1000) &&
      now < Math.min(input.exp, room.properties.exp) * 1000
    );
  }

  async issueToken(input: DailyToken): Promise<{ roomUrl: null }> {
    this.calls.push({ step: 'token', input });
    this.lastToken = this.mint(input);
    return { roomUrl: null };
  }

  /** Allows tests to exercise an issued credential without returning it to the browser. */
  lastIssuedToken(): string | undefined {
    return this.lastToken;
  }
}
