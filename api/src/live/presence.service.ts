import { type BeforeApplicationShutdown, Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import type { Actor } from '../auth/actor.js';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../database/redis.service.js';
import { PeopleService } from '../people/people.service.js';
import { LiveService } from './live.service.js';

const Watch = z.object({ userId: z.number().int().positive() });
const alive = 70_000;

/**
 * Who is here now. Each connection has an end time in Redis that its server keeps moving forward,
 * so a server that dies takes nobody "online" with it for more than a minute.
 */
@Injectable()
export class PresenceService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly here = new Map<string, number>();
  private beat: NodeJS.Timeout;

  constructor(
    private readonly live: LiveService,
    private readonly redis: RedisService,
    private readonly database: DatabaseService,
    private readonly people: PeopleService,
  ) {}

  onModuleInit(): void {
    this.live.onConnected.push((me, socketId) => this.came(me, socketId));
    this.live.onGone.push((me, socketId) => this.left(me, socketId));
    this.live.hear('watch', async (socket, me, data) => {
      const { userId } = Watch.parse(data);
      if (!(await this.people.maySee(me.id, userId, 'seeLastSeen'))) return null;
      await socket.join(`presence:${userId}`);
      return this.of(userId);
    });
    this.live.hear('unwatch', (socket, _me, data) => socket.leave(`presence:${Watch.parse(data).userId}`));
    this.people.onTrustChanged.push((userId) => this.checkWatchers(userId));
    this.beat = setInterval(() => void this.keep(), alive / 3).unref();
  }

  async of(userId: number): Promise<{ userId: number; isOnline: boolean; lastSeenAt: Date | null }> {
    const isOnline = (await this.redis.zcount(`online:${userId}`, Date.now(), '+inf')) > 0;
    const user = await this.database.user.findUnique({ where: { id: userId }, select: { lastSeenAt: true } });
    return { userId, isOnline, lastSeenAt: user?.lastSeenAt ?? null };
  }

  async isOnline(userId: number): Promise<boolean> {
    return (await this.redis.zcount(`online:${userId}`, Date.now(), '+inf')) > 0;
  }

  /** After a change of privacy, a block or a contact less: whoever may not see it any more hears nothing further. */
  async checkWatchers(userId: number): Promise<void> {
    const room = `presence:${userId}`;
    for (const socket of await this.live.inRoom(room)) {
      const { id } = socket.data.me as Actor;
      if (await this.people.maySee(id, userId, 'seeLastSeen')) continue;
      socket.leave(room);
      socket.emit('presence', { userId, isOnline: false, lastSeenAt: null });
    }
  }

  private async came(me: Actor, socketId: string): Promise<void> {
    const before = await this.isOnline(me.id);
    this.here.set(socketId, me.id);
    await this.redis
      .multi()
      .zremrangebyscore(`online:${me.id}`, 0, Date.now())
      .zadd(`online:${me.id}`, Date.now() + alive, socketId)
      .expire(`online:${me.id}`, 120)
      .exec();
    if (!before) this.live.toRoom(`presence:${me.id}`, 'presence', { userId: me.id, isOnline: true, lastSeenAt: null });
  }

  private async left(me: Actor, socketId: string): Promise<void> {
    this.here.delete(socketId);
    await this.redis.zrem(`online:${me.id}`, socketId);
    const lastSeenAt = new Date();
    await this.database.user.updateMany({ where: { id: me.id, deletedAt: null }, data: { lastSeenAt } });
    if (await this.isOnline(me.id)) return;
    this.live.toRoom(`presence:${me.id}`, 'presence', { userId: me.id, isOnline: false, lastSeenAt });
  }

  private async keep(): Promise<void> {
    const change = this.redis.multi();
    for (const [socketId, userId] of this.here) {
      change.zadd(`online:${userId}`, Date.now() + alive, socketId).expire(`online:${userId}`, 120);
    }
    await change.exec().catch(() => undefined);
  }

  beforeApplicationShutdown = () => clearInterval(this.beat);
}
