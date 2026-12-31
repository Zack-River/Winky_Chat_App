import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { AuditService } from '../auth/audit.service.js';
import { Limits } from '../auth/limits.js';
import { SessionService } from '../auth/session.service.js';
import { AccountService } from '../account/account.service.js';
import { Problem } from '../common/problem.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { LiveService } from '../live/live.service.js';
import { deviceName, deviceNumber, userName, userNumber } from './names.js';

export type Json = Record<string, any>;
type Signatures = Record<string, Record<string, string>>;
const kept = (value: unknown) => value as Prisma.InputJsonObject;
const mostOneTimeKeys = 200;
/** Everyone who writes to a device reads its keys, so nobody may make them long. */
const longest = 20_000;

/**
 * The post office for keys. It holds public keys and locked envelopes, and can open none of them.
 * Every device checks the signatures itself, so a key that this server invents is not used by anyone.
 */
@Injectable()
export class KeysService implements OnModuleInit {
  constructor(
    private readonly database: DatabaseService,
    private readonly live: LiveService,
    private readonly limits: Limits,
    private readonly sessions: SessionService,
    private readonly account: AccountService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.sessions.onDevicesChanged = (tx, userId) => this.devicesChanged(tx, userId);
  }

  /** My device's own keys, once, and new one-time keys whenever they run low. */
  async upload(me: Actor, input: { device_keys?: Json | null; one_time_keys?: Json; fallback_keys?: Json }) {
    const { device_keys: device, one_time_keys: once = {}, fallback_keys: fallback = {} } = input;
    const isNew = await this.database.write(async (tx) => {
      const isFirst = !!device && (await this.keepDevice(tx, me, device));
      const row =
        (isFallback: boolean) =>
        ([keyId, publicKey]: [string, unknown]) => ({
          deviceId: me.deviceId,
          keyId,
          publicKey: kept(publicKey),
          isFallback,
        });
      if (Object.keys(fallback).length) {
        await tx.oneTimeKey.deleteMany({ where: { deviceId: me.deviceId, isFallback: true } });
        await tx.oneTimeKey.createMany({
          data: Object.entries(fallback).slice(0, 1).map(row(true)),
          skipDuplicates: true,
        });
      }
      const waiting = await tx.oneTimeKey.count({ where: { deviceId: me.deviceId, isFallback: false } });
      const room = Math.max(0, mostOneTimeKeys - waiting);
      await tx.oneTimeKey.createMany({
        data: Object.entries(once).slice(0, room).map(row(false)),
        skipDuplicates: true,
      });
      if (isFirst) await this.devicesChanged(tx, me.id);
      return isFirst;
    });
    if (isNew) await this.tellAbout(me.id);
    return { one_time_key_counts: await this.counts(me.deviceId) };
  }

  /** A device keeps its keys for life. A second set under the same name would be somebody else. */
  private async keepDevice(tx: Tx, me: Actor, keys: Json): Promise<boolean> {
    if (keys.user_id !== userName(me.id) || keys.device_id !== deviceName(me.deviceId)) {
      throw new Problem('not_your_device', 403);
    }
    const { publicKeys } = await tx.device.findUniqueOrThrow({ where: { id: me.deviceId } });
    const known = publicKeys as Json | null;
    if (known && JSON.stringify(known.keys) !== JSON.stringify(keys.keys)) throw new Problem('already_exists', 409);
    const next = { ...keys, signatures: mix(known?.signatures, keys.signatures) };
    mustBeShort(next);
    await tx.device.update({ where: { id: me.deviceId }, data: { publicKeys: kept(next) } });
    return !known;
  }

  /** The public keys of people I share a chat with. */
  async query(me: Actor, names: string[]) {
    const people = await this.near(me, names.map(userNumber));
    const users = await this.database.user.findMany({
      where: { id: { in: people } },
      select: {
        id: true,
        identities: true,
        devices: {
          where: { signedOutAt: null, publicKeys: { not: Prisma.DbNull } },
          select: { id: true, publicKeys: true },
        },
      },
    });
    const answer = {
      device_keys: {} as Json,
      master_keys: {} as Json,
      self_signing_keys: {} as Json,
      user_signing_keys: {} as Json,
    };
    // Someone unknown, or without devices, gets an empty list, so the library stops asking.
    for (const name of names) answer.device_keys[name] = {};
    for (const { id, identities: own, devices } of users) {
      const name = userName(id);
      answer.device_keys[name] = Object.fromEntries(
        devices.map((device) => [deviceName(device.id), device.publicKeys]),
      );
      if (!own) continue;
      answer.master_keys[name] = own.master;
      answer.self_signing_keys[name] = own.selfSigning;
      if (id === me.id) answer.user_signing_keys[name] = own.userSigning;
    }
    return answer;
  }

  /** Takes one key of each device. Nobody else ever gets the same one. */
  async claim(me: Actor, wanted: Record<string, Record<string, string>>) {
    await this.limits.use('claim', me.id);
    const people = new Set(await this.near(me, Object.keys(wanted).map(userNumber)));
    const answer: Json = {};
    const taken: number[] = [];
    for (const [name, devices] of Object.entries(wanted)) {
      if (!people.has(userNumber(name))) continue;
      const own = await this.database.device.findMany({
        where: { id: { in: Object.keys(devices).map(deviceNumber) }, userId: userNumber(name), signedOutAt: null },
        select: { id: true },
      });
      for (const { id } of own) {
        const key = await this.take(id);
        if (!key) continue;
        taken.push(id);
        (answer[name] ??= {})[deviceName(id)] = { [key.key_id]: key.public_key };
      }
    }
    // They may be running low, and hear so in their next answer.
    this.live.toDevices(taken, 'mail');
    return { one_time_keys: answer, failures: {} };
  }

  private async take(deviceId: number) {
    const [once] = await this.database.$queryRaw<{ key_id: string; public_key: Json }[]>`
      DELETE FROM one_time_keys WHERE (device_id, key_id) = (
        SELECT device_id, key_id FROM one_time_keys WHERE device_id = ${deviceId} AND NOT is_fallback
        ORDER BY key_id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING key_id, public_key`;
    if (once) return once;
    const [last] = await this.database.$queryRaw<{ key_id: string; public_key: Json }[]>`
      UPDATE one_time_keys SET is_used = true WHERE device_id = ${deviceId} AND is_fallback RETURNING key_id, public_key`;
    return last;
  }

  /** Who I am, for all my devices. The first time is free, and replacing it needs the password. */
  async identify(
    me: Actor,
    keys: { master_key: Json; self_signing_key: Json; user_signing_key: Json },
    password?: string,
  ) {
    for (const key of Object.values(keys))
      if (key.user_id !== userName(me.id)) throw new Problem('not_your_device', 403);
    await this.limits.use('vouch', me.id);
    const data = {
      master: kept(keys.master_key),
      selfSigning: kept(keys.self_signing_key),
      userSigning: kept(keys.user_signing_key),
    };
    const known = await this.database.identity.findUnique({ where: { userId: me.id } });
    if (known) {
      if (!password) throw new Problem('already_exists', 409);
      await this.account.confirm(me, password);
    }
    await this.database
      .write(async (tx) => {
        if (known) {
          // The old recovery copy belongs to the old identity.
          await tx.keyBackup.deleteMany({ where: { userId: me.id } });
          await tx.identity.update({ where: { userId: me.id }, data: { ...data, updatedAt: new Date() } });
          await this.audit.record(tx, 'identity_replaced', me.id);
        } else await tx.identity.create({ data: { userId: me.id, ...data } });
        await this.devicesChanged(tx, me.id);
      })
      .catch((error: { code?: string }) => {
        throw error.code === 'P2002' ? new Problem('already_exists', 409) : error;
      });
    await this.tellAbout(me.id);
  }

  /** One of my devices vouches for another of mine. Others hear of it only when that is new. */
  async sign(me: Actor, signed: Json): Promise<void> {
    await this.limits.use('vouch', me.id);
    const own = (signed[userName(me.id)] ?? {}) as Record<string, Json>;
    const isNew = await this.database.write(async (tx) => {
      let isChanged = false;
      const add = (keys: Json, more: Signatures) => {
        const next = { ...keys, signatures: mix(keys.signatures, more) };
        mustBeShort(next);
        isChanged ||= JSON.stringify(next) !== JSON.stringify(keys);
        return kept(next);
      };
      for (const [name, value] of Object.entries(own)) {
        if (typeof value?.signatures !== 'object') continue;
        const id = deviceNumber(name);
        const device = id && (await tx.device.findFirst({ where: { id, userId: me.id, signedOutAt: null } }));
        if (device && device.publicKeys) {
          const publicKeys = add(device.publicKeys as Json, value.signatures);
          await tx.device.update({ where: { id }, data: { publicKeys } });
          continue;
        }
        const identity = await tx.identity.findUnique({ where: { userId: me.id } });
        const master = identity?.master as Json | undefined;
        if (!master || !Object.values(master.keys as Json).includes(name)) continue;
        await tx.identity.update({ where: { userId: me.id }, data: { master: add(master, value.signatures) } });
      }
      if (isChanged) await this.devicesChanged(tx, me.id);
      return isChanged;
    });
    if (isNew) await this.tellAbout(me.id);
  }

  /** Carries locked envelopes to single devices. */
  async post(
    me: Actor,
    input: { id: string; type: string; messages: Record<string, Record<string, Json>> },
  ): Promise<void> {
    await this.limits.use('mail', me.id);
    const people = new Set(await this.near(me, Object.keys(input.messages).map(userNumber)));
    const wanted = Object.entries(input.messages).flatMap(([name, devices]) =>
      people.has(userNumber(name))
        ? Object.entries(devices).map(([device, content]) => ({ userId: userNumber(name), device, content }))
        : [],
    );
    if (wanted.length > 2000) throw new Problem('too_large', 413);
    const devices = await this.database.device.findMany({
      where: { userId: { in: [...people] }, signedOutAt: null },
      select: { id: true, userId: true },
    });
    const owner = new Map(devices.map(({ id, userId }) => [id, userId]));
    const data = wanted.flatMap(({ userId, device, content }) => {
      const to =
        device === '*' ? devices.filter((one) => one.userId === userId).map(({ id }) => id) : [deviceNumber(device)];
      return to
        .filter((id) => owner.get(id) === userId && id !== me.deviceId)
        .map((toDeviceId) => ({
          toDeviceId,
          fromDeviceId: me.deviceId,
          clientId: input.id,
          type: input.type,
          content: kept(content),
        }));
    });
    const bytes = data.reduce((sum, { content }) => sum + JSON.stringify(content).length, 0);
    if (bytes) await this.limits.use('mailBytes', me.id, bytes);
    await this.database.deviceMail.createMany({ data, skipDuplicates: true });
    this.live.toDevices([...new Set(data.map(({ toDeviceId }) => toDeviceId))], 'mail');
  }

  /** What waits for this device. It stays until the device says it was taken, so a lost answer loses no key. */
  async mail(me: Actor, taken: number) {
    if (taken) await this.database.deviceMail.deleteMany({ where: { toDeviceId: me.deviceId, id: { lte: taken } } });
    const rows = await this.database.deviceMail.findMany({
      where: { toDeviceId: me.deviceId },
      select: { id: true, type: true, content: true, fromDevice: { select: { userId: true } } },
      orderBy: { id: 'asc' },
      take: 200,
    });
    const fallback = await this.database.oneTimeKey.count({
      where: { deviceId: me.deviceId, isFallback: true, isUsed: false },
    });
    return {
      events: rows.map(({ type, content, fromDevice }) => ({ type, content, sender: userName(fromDevice.userId) })),
      upTo: Number(rows.at(-1)?.id ?? 0),
      hasMore: rows.length === 200,
      one_time_key_counts: await this.counts(me.deviceId),
      unused_fallback: fallback ? ['signed_curve25519'] : [],
    };
  }

  private async counts(deviceId: number) {
    return { signed_curve25519: await this.database.oneTimeKey.count({ where: { deviceId, isFallback: false } }) };
  }

  /** Me, and those I share a chat with. Keys of others are none of my business. */
  private async near(me: Actor, ids: number[]): Promise<number[]> {
    const wanted = [...new Set(ids)].filter((id) => id > 0);
    // Who only asked to join a group is not in it yet.
    const rows = await this.database.$queryRaw<{ user_id: number }[]>`
      SELECT DISTINCT other.user_id FROM members mine
      JOIN chats c ON c.id = mine.chat_id
      JOIN members other ON other.chat_id = c.id
        AND (other.state = 'ACTIVE' OR (other.state = 'REQUESTED' AND c.kind = 'DIRECT'))
      WHERE mine.user_id = ${me.id} AND (mine.state = 'ACTIVE' OR (mine.state = 'REQUESTED' AND c.kind = 'DIRECT'))
        AND other.user_id = ANY(${wanted}::int[])`;
    const near = rows.map(({ user_id: id }) => id);
    return wanted.includes(me.id) && !near.includes(me.id) ? [...near, me.id] : near;
  }

  /**
   * A new round in each chat of this person. A message locked before the change is refused, and its device
   * locks it again for the devices there are now. So a new device misses nothing, and a gone one gets nothing.
   */
  devicesChanged(tx: Tx, userId: number) {
    return tx.$executeRaw`
      UPDATE chats SET key_round = key_round + 1 WHERE id IN (
        SELECT c.id FROM chats c JOIN members m ON m.chat_id = c.id
        WHERE m.user_id = ${userId} AND m.state IN ('ACTIVE', 'REQUESTED') ORDER BY c.id FOR UPDATE OF c)`;
  }

  private async tellAbout(userId: number): Promise<void> {
    const rows = await this.database.$queryRaw<{ user_id: number }[]>`
      SELECT DISTINCT other.user_id FROM members mine JOIN members other ON other.chat_id = mine.chat_id
      WHERE mine.user_id = ${userId} AND mine.state IN ('ACTIVE', 'REQUESTED') AND other.state IN ('ACTIVE', 'REQUESTED')`;
    this.live.toUsers([...new Set([userId, ...rows.map(({ user_id: id }) => id)])], 'keys', { userId });
  }
}

const mustBeShort = (keys: Json): void => {
  if (JSON.stringify(keys).length > longest) throw new Problem('too_large', 413);
};

const mix = (one: Signatures = {}, two: Signatures = {}): Signatures =>
  Object.fromEntries(
    [...new Set([...Object.keys(one), ...Object.keys(two)])].map((name) => [name, { ...one[name], ...two[name] }]),
  );
