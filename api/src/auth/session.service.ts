import { Injectable } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { digestBytes, randomToken } from '../common/secret.js';
import { AppConfig } from '../config.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import type { Actor } from './actor.js';
import { deviceName } from './device-name.js';

export const COOKIE = 'winky_device';
const days = 90;
const dayMs = 86_400_000;

/**
 * A signed-in browser is one row in devices. The cookie holds a random token and the database only its
 * hash, so a stolen database opens nothing. Every request looks the row up, so signing a device out works at once.
 */
@Injectable()
export class SessionService {
  /** Hear when devices are signed out, to close their connections and calls too. */
  readonly onSignedOut: ((deviceIds: number[]) => unknown)[] = [];
  /** Hears when somebody's list of devices changed, inside the same transaction. */
  onDevicesChanged: (tx: Tx, userId: number) => Promise<unknown> = () => Promise.resolve();

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
  ) {}

  async open(tx: Tx, request: FastifyRequest, reply: FastifyReply, userId: number): Promise<number> {
    const token = randomToken();
    const { id } = await tx.device.create({
      data: {
        userId,
        name: deviceName(request.headers['user-agent']),
        tokenHash: digestBytes(token),
        expiresAt: new Date(Date.now() + days * dayMs),
      },
    });
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.cookieSecure,
      path: '/',
      maxAge: 400 * 86_400, // The row decides when it ends. The browser only has to keep the token that long.
    });
    return id;
  }

  async actor(token: string | undefined, ip: string): Promise<Actor | undefined> {
    if (!token) return undefined;
    const now = new Date();
    const device = await this.database.device.findUnique({
      where: { tokenHash: digestBytes(token), signedOutAt: null, expiresAt: { gt: now } },
      select: {
        id: true,
        lastSeenAt: true,
        user: { select: { id: true, username: true, role: true, suspendedAt: true, deletedAt: true } },
      },
    });
    if (!device || device.user.suspendedAt || device.user.deletedAt) return undefined;
    // Used devices stay signed in. Writing it once in five minutes is enough.
    if (now.getTime() - device.lastSeenAt.getTime() > 5 * 60_000) {
      const expiresAt = new Date(now.getTime() + days * dayMs);
      await this.database.device.update({ where: { id: device.id }, data: { lastSeenAt: now, expiresAt } });
    }
    const { id, username, role } = device.user;
    return { id, username, role, deviceId: device.id, ip };
  }

  /** Signs out one device, some, or all of a person's. Says which. */
  async end(tx: Tx, userId: number, which: { only?: number; except?: number } = {}): Promise<number[]> {
    const ended = await tx.device.updateManyAndReturn({
      where: { userId, signedOutAt: null, id: { equals: which.only, not: which.except } },
      data: { signedOutAt: new Date() },
      select: { id: true },
    });
    const ids = ended.map(({ id }) => id);
    if (ids.length) {
      // Nobody can send to them any more, so what waited for them is of no use.
      await tx.oneTimeKey.deleteMany({ where: { deviceId: { in: ids } } });
      await tx.deviceMail.deleteMany({ where: { toDeviceId: { in: ids } } });
      await tx.pushSubscription.deleteMany({ where: { deviceId: { in: ids } } });
      await this.onDevicesChanged(tx, userId);
    }
    return ids;
  }

  /** Call it when the change is stored. */
  signedOut(deviceIds: number[]): void {
    if (deviceIds.length) for (const hear of this.onSignedOut) hear(deviceIds);
  }

  forget(reply: FastifyReply): void {
    reply.clearCookie(COOKIE, { path: '/' });
  }
}
