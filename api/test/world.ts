import type { Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { DatabaseService } from '../src/database/database.service.js';
import { RedisService } from '../src/database/redis.service.js';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface Answer<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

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
  return process.env.DATABASE_URL;
}

/** One browser: it keeps its own cookies. */
export class Browser {
  readonly cookies = new Map<string, string>();

  constructor(
    private readonly app: NestFastifyApplication,
    private readonly address: string,
  ) {}

  async send(method: Method, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const reply = await this.app.inject({
      method,
      url: `/api${url}`,
      payload: body as object,
      remoteAddress: this.address,
      headers: { cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '), ...headers },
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
  put = (url: string, body: unknown) => this.send('PUT', url, body);
  delete = (url: string) => this.send('DELETE', url);
}

/** The whole server with an empty database of its own. */
export class World {
  readonly database: DatabaseService;
  readonly redis: RedisService;
  private addresses = 0;

  private constructor(readonly app: NestFastifyApplication) {
    this.database = app.get(DatabaseService);
    this.redis = app.get(RedisService);
  }

  static async open(module?: Type): Promise<World> {
    await ownDatabase();
    const app = await createApp(module, ['error']);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const world = new World(app);
    await world.redis.flushdb();
    return world;
  }

  close = () => this.app.close();
  /** Each comes from another address, so limits for one never stop the next. */
  browser = (address = `10.0.${this.addresses >> 8}.${++this.addresses & 255}`) => new Browser(this.app, address);
}
