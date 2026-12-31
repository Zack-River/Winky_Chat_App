import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { SessionService } from '../auth/session.service.js';
import { ChatsService, type Place } from '../chats/chats.service.js';
import type { Locked } from '../chats/locked.js';
import { MessagesService } from '../chats/messages.service.js';
import { notFound, Problem } from '../common/problem.js';
import { AppConfig } from '../config.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import { RedisService } from '../database/redis.service.js';
import type { CallMember, Message, Prisma } from '../generated/prisma/client.js';
import type { CallEnd } from '../generated/prisma/enums.js';
import { LiveService } from '../live/live.service.js';
import { CallServer, type Seat, seatName } from './call-server.js';

/** How long it rings. */
const ringing = 45_000;
/** How long the other one may be cut off before a call of two is over. */
const alone = 30_000;
/** How long a device has to reach the call server after it was let in. */
const reaching = 20_000;
const mostInCall = 16;

const withMembers = { callMembers: { orderBy: { id: 'asc' } } } satisfies Prisma.CallInclude;
type FullCall = Prisma.CallGetPayload<{ include: typeof withMembers }>;

const isIn = ({ leftAt }: CallMember) => leftAt === null;
const seat = ({ userId, deviceId }: CallMember): Seat => ({ userId, deviceId: deviceId ?? 0 });
const everyone = ({ callMembers }: FullCall) => [...new Set(callMembers.map(({ userId }) => userId))];

/**
 * Who is in a call, and when it is over. The database decides, under the same lock as the chat's messages. What the
 * call server says is only a hint: after each of its news, and every few seconds, the two lists are compared.
 */
@Injectable()
export class CallsService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Calls');
  private timer?: ReturnType<typeof setInterval>;
  /** Hear when a call begins to ring. */
  readonly onRinging: ((call: { id: string; chatId: number; startedById: number }) => void)[] = [];

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly chats: ChatsService,
    private readonly messages: MessagesService,
    private readonly live: LiveService,
    private readonly limits: Limits,
    private readonly sessions: SessionService,
    private readonly server: CallServer,
  ) {}

  onModuleInit(): void {
    this.chats.onChanged.push(async (chatId) => {
      const call = await this.database.call.findFirst({ where: { chatId, endedAt: null }, select: { id: true } });
      if (call) await this.look(call.id, chatId);
    });
    this.sessions.onSignedOut.push((deviceIds) =>
      this.devicesGone(deviceIds).catch((error) => this.logger.error(error)),
    );
  }

  onApplicationBootstrap(): void {
    if (!this.config.runJobs || !this.config.calls) return;
    let round = 0;
    this.timer = setInterval(() => {
      void this.sweep(++round % 5 === 0).catch((error) => this.logger.error(error));
    }, 3000);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** The calls that run now in my chats. */
  async list(me: Actor) {
    const calls = await this.database.call.findMany({
      where: { endedAt: null, chat: { members: { some: { userId: me.id, state: 'ACTIVE' } } } },
      include: { ...withMembers, chat: { select: { keyRound: true } } },
      orderBy: { startedAt: 'asc' },
    });
    return Promise.all(calls.map((call) => this.show(call, call.chat.keyRound, me)));
  }

  /** Rings the others. When a call runs in this chat already, I join that one: two who call each other meet. */
  async start(me: Actor, chatId: number, input: { id: string; withVideo: boolean; keyRound: number; key: Locked }) {
    await this.limits.use('call', me.id);
    // The device names its call. With the name of somebody else's, it could open or close that one.
    const known = await this.database.call.findUnique({ where: { id: input.id }, select: { chatId: true } });
    if (known && known.chatId !== chatId) throw new Problem('already_exists', 409);
    await this.server.open(input.id);
    const { id } = await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, chatId, me.id);
      const running = await tx.call.findFirst({ where: { chatId, endedAt: null }, include: withMembers });
      if (running) return this.enter(tx, place, running, me);
      await this.mayCall(tx, place, me.id);
      this.messages.mustKnowRound(place, input.keyRound);
      const made = await tx.call.create({
        data: {
          id: input.id,
          chatId,
          startedById: me.id,
          withVideo: input.withVideo,
          keyLocked: JSON.stringify(input.key),
          keyRound: input.keyRound,
          keyFromId: me.id,
        },
        include: withMembers,
      });
      return this.enter(tx, place, made, me);
    });
    if (id !== input.id) await this.server.close(input.id);
    const answer = await this.letIn(me, id, chatId);
    if (id === input.id) for (const hear of this.onRinging) hear({ id, chatId, startedById: me.id });
    return answer;
  }

  async join(me: Actor, id: string) {
    const { chatId } = await this.inCall(id, me.id, (tx, place, call) => this.enter(tx, place, call, me));
    return this.letIn(me, id, chatId);
  }

  async leave(me: Actor, id: string): Promise<void> {
    // First there and then here. The other way round, a comparison in between would take me for someone who came back.
    await this.server.putOut(id, { userId: me.id, deviceId: me.deviceId });
    const { chatId, message } = await this.inCall(id, me.id, async (tx, place, call) => {
      const mine = call.callMembers.findLast(({ userId }) => userId === me.id);
      if (mine?.deviceId !== me.deviceId) return { chatId: call.chatId }; // I went on with another device
      // The news that I am gone may be here before me. Then I count as cut off, but I did hang up.
      if (isIn(mine)) await tx.callMember.update({ where: { id: mine.id }, data: { leftAt: new Date() } });
      return { chatId: call.chatId, message: await this.settle(tx, place, id, true) };
    });
    await this.told(id, chatId, message);
  }

  /** In a chat of two it ends the call. In a group it only stops the ringing on my devices. */
  async refuse(me: Actor, id: string): Promise<void> {
    const { chatId, message } = await this.inCall(id, me.id, async (tx, place, call) => {
      const isTaken = everyone(call).length > 1 || call.startedById === me.id;
      const ends = place.chat.kind === 'DIRECT' && !isTaken;
      return { chatId: call.chatId, message: ends ? await this.end(tx, place, call, 'DECLINED', [me.id]) : undefined };
    });
    if (message) return this.told(id, chatId, message);
    await this.redis.set(`call:refused:${id}:${me.id}`, '1', 'PX', ringing);
    this.live.toUsers([me.id], 'call', { chatId });
  }

  /** The members or their devices changed. Of all who make a new key at that moment, the first one counts. */
  async newKey(me: Actor, id: string, input: { number: number; keyRound: number; key: Locked }) {
    const { chatId, keyRound } = await this.inCall(id, me.id, async (tx, place, call) => {
      const isHere = call.callMembers.some((one) => isIn(one) && one.userId === me.id && one.deviceId === me.deviceId);
      if (!isHere) throw notFound();
      this.messages.mustKnowRound(place, input.keyRound);
      if (input.number !== call.keyNumber + 1 || call.keyRound === place.chat.keyRound) {
        throw new Problem('key_made', 409);
      }
      await tx.call.update({
        where: { id },
        data: {
          keyLocked: JSON.stringify(input.key),
          keyNumber: input.number,
          keyRound: input.keyRound,
          keyFromId: me.id,
        },
      });
      return { chatId: call.chatId, keyRound: place.chat.keyRound };
    });
    await this.tell(chatId);
    return this.show(await this.find(id), keyRound, me);
  }

  // ---- Comparing with the call server

  /** Looks at every running call: whether it rang long enough, and whether everyone is still there. */
  async sweep(withServer = true): Promise<void> {
    const running = await this.database.call.findMany({ where: { endedAt: null }, select: { id: true } });
    await Promise.allSettled(running.map(({ id }) => this.compare(id, withServer)));
  }

  /** The call server says that something happened in a call. */
  async news(id: string): Promise<void> {
    await this.compare(id);
  }

  /**
   * Whoever disappeared has left, and whoever came back after a cut is in again. Someone who is there without being
   * allowed is put out: taken out of the group, signed out, or there with a pass that is of no use any more.
   */
  private async compare(id: string, withServer = true): Promise<void> {
    const asked = Date.now();
    const there = withServer ? await this.server.present(id) : undefined;
    const known = await this.database.call.findUnique({ where: { id }, select: { chatId: true, endedAt: true } });
    // Its place opens a moment before the call is stored. If that never happens, the place closes by itself.
    if (!known) return;
    if (known.endedAt) return void (await this.server.close(id));
    const { chatId } = known;
    const result = await this.database.write(async (tx) => {
      const chat = await this.hold(tx, chatId);
      const call = await tx.call.findUniqueOrThrow({ where: { id }, include: withMembers });
      if (call.endedAt) return { out: there ?? [], isNew: false };
      const seats = [...call.callMembers.filter(isIn).map(seat), ...(there ?? [])];
      const allowed = await this.allowed(tx, chatId, seats);
      const out = seats.filter((one) => !allowed.has(seatName(one)));
      let isNew = false;
      for (const row of call.callMembers.filter(isIn)) {
        const name = seatName(seat(row));
        const isGone =
          there && !there.some((one) => seatName(one) === name) && asked - row.joinedAt.getTime() > reaching;
        if (allowed.has(name) && !isGone) continue;
        await tx.callMember.update({ where: { id: row.id }, data: { leftAt: new Date() } });
        isNew = true;
      }
      for (const one of there ?? []) {
        if (!allowed.has(seatName(one))) continue;
        const open = call.callMembers.find((row) => isIn(row) && row.userId === one.userId);
        const last = call.callMembers.findLast((row) => seatName(seat(row)) === seatName(one));
        // They are in with another device, or were never let in.
        if (open ? open.deviceId !== one.deviceId : !last) out.push(one);
        else if (!open && last!.leftAt!.getTime() < asked) {
          await tx.callMember.create({ data: { callId: id, ...one } });
          isNew = true;
        }
      }
      return { out, isNew, message: await this.settle(tx, { chat }, id) };
    });
    await Promise.all(result.out.map((one) => this.server.putOut(id, one)));
    if (result.isNew || result.message) await this.told(id, chatId, result.message);
  }

  /** The chat changed. Its people see the call anew, because it may need another key now. */
  private async look(id: string, chatId: number): Promise<void> {
    await this.compare(id);
    await this.tell(chatId);
  }

  private async devicesGone(deviceIds: number[]): Promise<void> {
    const calls = await this.database.call.findMany({
      where: {
        endedAt: null,
        chat: { members: { some: { user: { devices: { some: { id: { in: deviceIds } } } } } } },
      },
      select: { id: true, chatId: true },
    });
    for (const { id, chatId } of calls) await this.look(id, chatId);
  }

  private async allowed(tx: Tx, chatId: number, seats: Seat[]): Promise<Set<string>> {
    const devices = await tx.device.findMany({
      where: {
        id: { in: seats.map(({ deviceId }) => deviceId) },
        signedOutAt: null,
        user: { suspendedAt: null, members: { some: { chatId, state: 'ACTIVE' } } },
      },
      select: { id: true, userId: true },
    });
    return new Set(devices.map(({ id, userId }) => seatName({ userId, deviceId: id })));
  }

  // ---- Inside a transaction, with the chat locked

  private async hold(tx: Tx, chatId: number): Promise<Place['chat']> {
    await tx.$queryRaw`SELECT id FROM chats WHERE id = ${chatId} FOR UPDATE`;
    return tx.chat.findUniqueOrThrow({ where: { id: chatId } });
  }

  /** Works on a running call of a chat I am in. */
  private async inCall<T>(id: string, myId: number, work: (tx: Tx, place: Place, call: FullCall) => Promise<T>) {
    const known = await this.database.call.findUnique({ where: { id }, select: { chatId: true } });
    if (!known) throw notFound();
    return this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, known.chatId, myId);
      if (place.mine.state !== 'ACTIVE') throw notFound();
      const call = await tx.call.findUniqueOrThrow({ where: { id }, include: withMembers });
      if (call.endedAt) throw new Problem('call_over', 410);
      return work(tx, place, call);
    });
  }

  private async mayCall(tx: Tx, place: Place, myId: number): Promise<void> {
    if (place.chat.kind === 'SELF') throw new Problem('that_is_you', 409);
    await this.messages.mayWrite(tx, place, myId);
    // Someone who has not accepted me yet can be written to, but not rung.
    const isWaiting = { chatId: place.chat.id, state: 'REQUESTED' as const };
    if (place.chat.kind === 'DIRECT' && (await tx.member.count({ where: isWaiting }))) {
      throw new Problem('wait_for_answer', 403);
    }
  }

  /** In with this device. If another one of mine is in, it goes. */
  private async enter(tx: Tx, place: Place, call: FullCall, me: Actor): Promise<{ id: string; chatId: number }> {
    if (place.mine.state !== 'ACTIVE') throw notFound();
    if (place.chat.kind === 'DIRECT') await this.messages.mayWrite(tx, place, me.id);
    const inside = call.callMembers.filter(isIn);
    const mine = inside.find(({ userId }) => userId === me.id);
    if (!mine && inside.length >= mostInCall) throw new Problem('call_full', 409);
    if (mine?.deviceId !== me.deviceId) {
      if (mine) await tx.callMember.update({ where: { id: mine.id }, data: { leftAt: new Date() } });
      await tx.callMember.create({ data: { callId: call.id, userId: me.id, deviceId: me.deviceId } });
    }
    return { id: call.id, chatId: call.chatId };
  }

  /** Ends the call when it is over, and gives the line that says so. */
  private async settle(tx: Tx, place: Pick<Place, 'chat'>, id: string, isByWill = false): Promise<Message | undefined> {
    const call = await tx.call.findUniqueOrThrow({ where: { id }, include: withMembers });
    const inside = call.callMembers.filter(isIn).length;
    const isAnswered = everyone(call).length > 1;
    const now = Date.now();
    if (!isAnswered) {
      const isOver = !inside || now - call.startedAt.getTime() > ringing;
      return isOver ? this.end(tx, place, call, 'MISSED') : undefined;
    }
    const lastLeft = Math.max(0, ...call.callMembers.map(({ leftAt }) => leftAt?.getTime() ?? 0));
    const isLeftAlone = place.chat.kind === 'DIRECT' && inside === 1 && (isByWill || now - lastLeft > alone);
    return !inside || isLeftAlone ? this.end(tx, place, call, 'FINISHED') : undefined;
  }

  private async end(
    tx: Tx,
    place: Pick<Place, 'chat'>,
    call: FullCall,
    end: CallEnd,
    alsoKnow: number[] = [],
  ): Promise<Message> {
    const now = new Date();
    const people = everyone(call);
    const answered = call.callMembers.find(({ userId }) => userId !== call.callMembers[0].userId)?.joinedAt;
    await tx.call.update({ where: { id: call.id }, data: { endedAt: now, endReason: end, keyLocked: null } });
    await tx.callMember.updateMany({ where: { callId: call.id, leftAt: null }, data: { leftAt: now } });
    const chatId = call.chatId;
    const starter = await tx.member.findFirst({ where: { chatId, userId: call.startedById ?? 0, state: 'ACTIVE' } });
    const message = await this.messages.write(tx, place, {
      senderId: starter?.userId ?? null,
      clientId: call.id,
      kind: 'CALL',
      details: {
        withVideo: call.withVideo,
        end,
        seconds: answered ? Math.round((now.getTime() - answered.getTime()) / 1000) : 0,
        userIds: people,
      },
    });
    // It is news only for those who missed it.
    await tx.member.updateMany({
      where: { chatId, userId: { in: [...people, ...alsoKnow] }, readTo: message.number - 1 },
      data: { deliveredTo: message.number, readTo: message.number },
    });
    return message;
  }

  // ---- Telling

  private find = (id: string) => this.database.call.findUniqueOrThrow({ where: { id }, include: withMembers });

  private async letIn(me: Actor, id: string, chatId: number) {
    const [call, { keyRound }, token] = await Promise.all([
      this.find(id),
      this.database.chat.findUniqueOrThrow({ where: { id: chatId }, select: { keyRound: true } }),
      this.server.pass(id, { userId: me.id, deviceId: me.deviceId }),
    ]);
    // The device I moved away from, if there is one.
    const others = call.callMembers.filter((one) => one.userId === me.id && one.deviceId !== me.deviceId);
    await Promise.all(others.map((one) => this.server.putOut(id, seat(one))));
    await this.tell(chatId);
    return { call: await this.show(call, keyRound, me), token };
  }

  private async told(id: string, chatId: number, message?: Message): Promise<void> {
    await this.tell(chatId);
    if (!message) return;
    await this.server.close(id);
    await this.messages.tell(message);
    await this.chats.changed(chatId);
  }

  /** Every member's devices ask again which calls run. */
  private async tell(chatId: number): Promise<void> {
    const members = await this.database.member.findMany({ where: { chatId }, select: { userId: true } });
    this.live.toUsers(
      members.map(({ userId }) => userId),
      'call',
      { chatId },
    );
  }

  private async show(call: FullCall, keyRound: number, me: Actor) {
    const wasIn = call.callMembers.some(({ userId }) => userId === me.id);
    const isYoung = Date.now() - call.startedAt.getTime() < ringing;
    return {
      id: call.id,
      chatId: call.chatId,
      withVideo: call.withVideo,
      startedBy: call.startedById,
      startedAt: call.startedAt,
      isRinging: !wasIn && isYoung && !(await this.redis.exists(`call:refused:${call.id}:${me.id}`)),
      people: call.callMembers.filter(isIn).map((one) => ({ ...seat(one), joinedAt: one.joinedAt })),
      key: {
        number: call.keyNumber,
        userId: call.keyFromId,
        body: JSON.parse(call.keyLocked ?? 'null') as Locked | null,
      },
      isKeyOld: call.keyRound !== keyRound,
    };
  }
}
