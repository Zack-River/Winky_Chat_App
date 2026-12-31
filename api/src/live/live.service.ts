import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { createAdapter } from '@socket.io/redis-adapter';
import { parseCookie } from 'cookie';
import type { Server as HttpServer } from 'node:http';
import { Redis } from 'ioredis';
import { type RemoteSocket, Server, type Socket } from 'socket.io';
import type { Actor } from '../auth/actor.js';
import { COOKIE, SessionService } from '../auth/session.service.js';
import { AppConfig } from '../config.js';
import { RedisService } from '../database/redis.service.js';

export type Hearer = (socket: Socket, me: Actor, data: unknown) => Promise<unknown> | unknown;

/**
 * The open connections. They only carry news: everything lasting goes through the API and the database first,
 * so a lost connection loses nothing. Redis passes news between servers.
 */
@Injectable()
export class LiveService implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown {
  private io: Server;
  private bus: Redis[];
  private readonly hearers = new Map<string, Hearer>();
  private checking?: ReturnType<typeof setInterval>;
  /** What still has to be noted about connections that just ended. */
  private readonly leaving = new Set<Promise<unknown>>();
  onConnected: ((me: Actor, socketId: string) => Promise<unknown>)[] = [];
  onGone: ((me: Actor, socketId: string) => Promise<unknown>)[] = [];

  constructor(
    private readonly config: AppConfig,
    private readonly host: HttpAdapterHost,
    private readonly sessions: SessionService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.bus = [new Redis(this.config.redisUrl), new Redis(this.config.redisUrl)];
    for (const one of this.bus) one.on('error', (error) => new Logger('Live').error(error.message));
    const { pathname } = new URL(this.config.databaseUrl);
    this.io = new Server(this.host.httpAdapter.getHttpServer() as HttpServer, {
      path: '/api/live',
      serveClient: false,
      maxHttpBufferSize: 10_000,
      adapter: createAdapter(this.bus[0], this.bus[1], { key: `winky${pathname}` }),
      // A page of another website may try to open a connection, and this check stops it.
      allowRequest: (request, done) =>
        done(null, !request.headers.origin || request.headers.origin === this.config.publicUrl.origin),
    });
    this.io.use((socket, next) => {
      this.sessions
        .actor(parseCookie(socket.handshake.headers.cookie ?? '')[COOKIE], socket.handshake.address)
        .then((me) => {
          if (!me) return next(new Error('sign_in_needed'));
          socket.data.me = me;
          next();
        }, next);
    });
    this.io.on('connection', (socket) => void this.welcome(socket));
    this.checking = setInterval(() => void this.check().catch((error) => new Logger('Live').error(error)), 45_000);
    this.sessions.onSignedOut.push((ids) => this.io.in(ids.map((id) => `device:${id}`)).disconnectSockets(true));
  }

  /**
   * The word that a device was signed out can get lost between servers, or come while it is still connecting.
   * So each server also looks for itself.
   */
  async check(): Promise<void> {
    const sockets = [...this.io.sockets.sockets.values()];
    if (!sockets.length) return;
    const deviceOf = (socket: Socket) => (socket.data.me as Actor).deviceId;
    const known = await this.sessions.stillIn([...new Set(sockets.map(deviceOf))]);
    for (const socket of sockets) if (!known.has(deviceOf(socket))) socket.disconnect(true);
  }

  /** What a device may say over the connection. */
  hear(event: string, hearer: Hearer): void {
    this.hearers.set(event, hearer);
  }

  toUsers(ids: number[], event: string, data: unknown, exceptDevice?: number): void {
    if (!ids.length) return;
    const rooms = this.io.to(ids.map((id) => `user:${id}`));
    (exceptDevice ? rooms.except(`device:${exceptDevice}`) : rooms).emit(event, data);
  }

  toDevices(ids: number[], event: string, data: unknown = {}): void {
    if (ids.length) this.io.to(ids.map((id) => `device:${id}`)).emit(event, data);
  }

  toRoom(room: string, event: string, data: unknown): void {
    this.io.to(room).emit(event, data);
  }

  /** The connections in a room, on all servers. */
  inRoom = (room: string): Promise<RemoteSocket<any, any>[]> => this.io.in(room).fetchSockets();

  private async welcome(socket: Socket): Promise<void> {
    const me = socket.data.me as Actor;
    for (const [event, hearer] of this.hearers) {
      socket.on(event, (data: unknown, answer?: (value: unknown) => void) => {
        this.redis
          .count(`limit:live:${me.deviceId}`, 10)
          .then((count) => (count > 100 ? undefined : hearer(socket, me, data)))
          .then((value) => typeof answer === 'function' && answer(value ?? null))
          .catch(() => typeof answer === 'function' && answer(null));
      });
    }
    socket.on('disconnect', () => {
      const noted = Promise.allSettled(this.onGone.map((hear) => hear(me, socket.id)));
      this.leaving.add(noted);
      void noted.then(() => this.leaving.delete(noted));
    });
    await socket.join([`user:${me.id}`, `device:${me.deviceId}`]);
    // Signed out in the moment between the two?
    if (!(await this.sessions.stillIn([me.deviceId])).size) return void socket.disconnect(true);
    await Promise.allSettled(this.onConnected.map((hear) => hear(me, socket.id)));
    // Only now is nothing missed: what came before is found by asking, and what comes later arrives here.
    socket.emit('ready');
  }

  /**
   * First nobody new comes in, or the devices would come straight back: this server has the fewest connections now.
   * Then they are told in small groups, so the other servers do not get all of them in the same moment.
   */
  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.checking);
    (this.host.httpAdapter.getHttpServer() as HttpServer).close();
    const sockets = [...(this.io?.sockets.sockets.values() ?? [])];
    const group = Math.max(25, Math.ceil(sockets.length / 50));
    for (let at = 0; at < sockets.length; at += group) {
      if (at) await new Promise((resolve) => setTimeout(resolve, 100));
      for (const socket of sockets.slice(at, at + group)) socket.disconnect(true);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    await Promise.all(this.leaving);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.io?.close();
    for (const one of this.bus ?? []) one.disconnect();
  }
}
