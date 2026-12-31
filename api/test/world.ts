import type { Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { io, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { SessionService } from '../src/auth/session.service.js';
import { hashPassword } from '../src/common/secret.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RedisService } from '../src/database/redis.service.js';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface Answer<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

/** The password of every invented person. */
export const secret = 'correct horse battery';

/** Looks like a locked message. What is inside does not matter to the server. */
export const locked = () => ({
  algorithm: 'm.megolm.v1.aes-sha2',
  ciphertext: randomBytes(90).toString('base64'),
  sender_key: 'k'.repeat(43),
  session_id: 's'.repeat(43),
  device_id: 'D1',
});

/** A copy of the empty database for one test file, and a part of Redis for its worker. */
export async function ownDatabase(): Promise<string> {
  const template = process.env.TEST_DATABASE_URL!;
  const name = `winky_test_${randomUUID().slice(0, 8)}`;
  const server = new pg.Client(template.replace(/_test$/, ''));
  await server.connect();
  // Two copies cannot be made at the same moment, so they take turns.
  await server.query('SELECT pg_advisory_lock(1)');
  await server.query(`CREATE DATABASE ${name} TEMPLATE winky_test`);
  await server.end();
  process.env.DATABASE_URL = template.replace(/winky_test$/, name);
  const redis = new URL(process.env.REDIS_URL!);
  redis.pathname = `/${1 + (Number(process.env.VITEST_POOL_ID ?? 1) % 15)}`;
  process.env.REDIS_URL = redis.href;
  process.env.FILES_PATH = await mkdtemp(join(tmpdir(), 'winky-'));
  process.env.RUN_JOBS = 'false';
  return process.env.DATABASE_URL;
}

/** One browser: it keeps its own cookies. */
export class Browser {
  readonly cookies = new Map<string, string>();

  constructor(
    private readonly app: NestFastifyApplication,
    readonly address: string,
  ) {}

  get cookie(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async send(method: Method, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const reply = await this.app.inject({
      method,
      url: `/api${url}`,
      payload: body as object,
      remoteAddress: this.address,
      headers: { cookie: this.cookie, ...headers },
    });
    for (const { name, value } of reply.cookies) {
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    const isJson = String(reply.headers['content-type']).includes('json');
    return { status: reply.statusCode, body: isJson ? reply.json() : reply.body, headers: reply.headers };
  }

  get = (url: string) => this.send('GET', url);
  post = (url: string, body: unknown = {}) => this.send('POST', url, body);
  patch = (url: string, body: unknown) => this.send('PATCH', url, body);
  put = (url: string, body: unknown = {}) => this.send('PUT', url, body);
  delete = (url: string) => this.send('DELETE', url);
}

/** Everything one device hears over its connection. */
export class Listener {
  private readonly news: { event: string; data: any }[] = [];
  private readonly waiting: { event: string; done: (data: any) => void }[] = [];
  readonly closed: Promise<unknown>;

  constructor(private readonly socket: Socket) {
    this.closed = new Promise((resolve) => socket.on('disconnect', resolve));
    socket.onAny((event: string, data: unknown) => {
      const index = this.waiting.findIndex((one) => one.event === event);
      if (index >= 0) this.waiting.splice(index, 1)[0].done(data);
      else if (event !== 'ready') this.news.push({ event, data });
    });
  }

  /** The oldest one not taken yet, or the next to come. */
  next(event: string): Promise<any> {
    const index = this.news.findIndex((one) => one.event === event);
    if (index >= 0) return Promise.resolve(this.news.splice(index, 1)[0].data);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Nothing heard: ${event}`)), 4000);
      const done = (data: unknown) => {
        clearTimeout(timer);
        resolve(data);
      };
      this.waiting.push({ event, done });
    });
  }

  ask = (event: string, data: unknown): Promise<any> => this.socket.timeout(4000).emitWithAck(event, data);
  heard = (event?: string) => this.news.filter((one) => !event || one.event === event);
  clear = () => void (this.news.length = 0);
  close = () => this.socket.close();
}

/** The whole server with an empty database of its own. */
export class World {
  readonly database: DatabaseService;
  readonly redis: RedisService;
  private passwordHash?: Promise<string>;
  private addresses = 0;
  private readonly sockets: Socket[] = [];

  private constructor(readonly app: NestFastifyApplication) {
    this.database = app.get(DatabaseService);
    this.redis = app.get(RedisService);
  }

  static async open(module?: Type): Promise<World> {
    await ownDatabase();
    const app = await createApp(module, ['error']);
    await app.listen(0, '127.0.0.1');
    const world = new World(app);
    await world.redis.flushdb();
    return world;
  }

  /** One more server with the same database and Redis, as when several share the work. */
  static async beside(): Promise<World> {
    const app = await createApp(undefined, ['error']);
    await app.listen(0, '127.0.0.1');
    return new World(app);
  }

  /** The same device, now talking to this server. */
  take(from: Browser): Browser {
    const browser = this.browser(from.address);
    for (const [name, value] of from.cookies) browser.cookies.set(name, value);
    return browser;
  }

  /** Each comes from another address, so limits for one never stop the next. */
  browser = (address = `10.0.${this.addresses >> 8}.${++this.addresses & 255}`) => new Browser(this.app, address);

  /** Someone who joined, and their first device. Made without the slow password work, which has its own tests. */
  async person(username: string): Promise<{ browser: Browser; id: number }> {
    this.passwordHash ??= hashPassword(secret);
    const { id } = await this.database.user.create({
      data: { username, displayName: username, language: 'en', passwordHash: await this.passwordHash },
    });
    return { browser: await this.enter(id), id };
  }

  /** One more device of someone who joined. */
  async signIn(username: string): Promise<Browser> {
    const { id } = await this.database.user.findUniqueOrThrow({ where: { username } });
    return this.enter(id);
  }

  private async enter(id: number): Promise<Browser> {
    const browser = this.browser();
    const request = { headers: {} } as FastifyRequest;
    const reply = { setCookie: (name: string, value: string) => void browser.cookies.set(name, value) };
    const sessions = this.app.get(SessionService);
    await sessions.open(this.database, request, reply as unknown as FastifyReply, id);
    return browser;
  }

  get address(): string {
    const { port } = this.app.getHttpServer().address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  listen(browser: Browser, origin = process.env.PUBLIC_URL!): Promise<Listener> {
    const socket = io(this.address, {
      path: '/api/live',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: { cookie: browser.cookie, origin },
    });
    const listener = new Listener(socket);
    this.sockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.on('ready', () => resolve(listener));
      socket.on('connect_error', reject);
      socket.on('disconnect', () => reject(new Error('closed')));
    });
  }

  /** Long enough for anything on its way to arrive. */
  quiet = () => new Promise((resolve) => setTimeout(resolve, 150));

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.close();
    await this.app.close();
  }
}
