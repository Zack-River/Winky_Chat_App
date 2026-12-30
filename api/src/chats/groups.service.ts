import { Injectable, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AccountService } from '../account/account.service.js';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { notFound, Problem } from '../common/problem.js';
import { digestBytes, randomToken } from '../common/secret.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import type { Invite, Message, Prisma } from '../generated/prisma/client.js';
import type { MemberRole } from '../generated/prisma/enums.js';
import { PeopleService } from '../people/people.service.js';
import { ChatsService, type Place } from './chats.service.js';
import { MessagesService } from './messages.service.js';

const mostMembers = 256;

export interface Settings {
  title?: string;
  about?: string | null;
  onlyAdminsWrite?: boolean;
  approveJoining?: boolean;
  disappearDays?: number | null;
}

/**
 * Who is in a group, and who may change that. Every change takes the chat's lock, gets a number like any message,
 * and starts a new round of keys. So everyone agrees on what came before a person left, and what came after.
 */
@Injectable()
export class GroupsService implements OnModuleInit {
  constructor(
    private readonly database: DatabaseService,
    private readonly chats: ChatsService,
    private readonly messages: MessagesService,
    private readonly people: PeopleService,
    private readonly limits: Limits,
    private readonly account: AccountService,
  ) {}

  onModuleInit(): void {
    this.account.onDelete.push(async (tx, userId) => {
      await tx.member.deleteMany({ where: { userId, state: 'REQUESTED', chat: { kind: 'GROUP' } } });
      const groups = await tx.member.findMany({
        where: { userId, state: 'ACTIVE', chat: { kind: 'GROUP' } },
        select: { chatId: true },
        orderBy: { chatId: 'asc' },
      });
      for (const { chatId } of groups)
        await this.takeOut(tx, await this.chats.lock(tx, chatId, userId), userId, userId);
    });
  }

  async create(me: Actor, input: { title: string; about: string | null; userIds: number[] }) {
    await this.limits.use('newChat', me.id);
    const { id, refused } = await this.database.write(async (tx) => {
      const { title, about, userIds } = input;
      const { id: chatId } = await tx.chat.create({ data: { kind: 'GROUP', title, about, createdById: me.id } });
      await tx.member.create({ data: { chatId, userId: me.id, role: 'OWNER' } });
      const place = await this.chats.lock(tx, chatId, me.id);
      await this.say(tx, place, me.id, { type: 'created', title });
      return { id: chatId, ...(await this.bring(tx, place, me.id, userIds)) };
    });
    await this.chats.changed(id);
    return { chat: await this.chats.read(me, id), refused };
  }

  /** Adds people who allow it. The others are named, so they can be sent a link instead. */
  async add(me: Actor, id: number, userIds: number[]) {
    const { refused, said } = await this.asAdmin(me, id, (tx, place) => this.bring(tx, place, me.id, userIds));
    await this.told(id, said);
    return { chat: await this.chats.read(me, id), refused };
  }

  /** Takes a member out, or refuses someone who asked to come in. */
  async remove(me: Actor, id: number, userId: number) {
    if (userId === me.id) throw new Problem('that_is_you', 409);
    const said = await this.asAdmin(me, id, async (tx, place) => {
      const target = await this.memberOf(tx, id, userId);
      if (target.state === 'REQUESTED') {
        await tx.member.delete({ where: { chatId_userId: { chatId: id, userId } } });
        return [];
      }
      if (target.state !== 'ACTIVE') throw notFound();
      if (target.role !== 'MEMBER' && place.mine.role !== 'OWNER') throw new Problem('only_owner', 403);
      return this.takeOut(tx, place, userId, me.id);
    });
    await this.told(id, said, [userId]);
    return this.chats.read(me, id);
  }

  async leave(me: Actor, id: number): Promise<void> {
    const said = await this.database.write(async (tx) => {
      const place = await this.group(tx, id, me.id);
      if (place.mine.state === 'REQUESTED') {
        await tx.member.delete({ where: { chatId_userId: { chatId: id, userId: me.id } } });
        return [];
      }
      if (place.mine.state !== 'ACTIVE') throw notFound();
      return this.takeOut(tx, place, me.id, me.id);
    });
    await this.told(id, said, [me.id]);
  }

  async setRole(me: Actor, id: number, userId: number, role: MemberRole) {
    if (userId === me.id) throw new Problem('that_is_you', 409);
    const said = await this.asAdmin(me, id, async (tx, place) => {
      const target = await this.memberOf(tx, id, userId);
      if (target.state !== 'ACTIVE') throw notFound();
      if ((target.role !== 'MEMBER' || role === 'OWNER') && place.mine.role !== 'OWNER') {
        throw new Problem('only_owner', 403);
      }
      if (target.role === role) return [];
      // Only one owner may exist at any moment, so the old one steps down first.
      if (role === 'OWNER') await this.change(tx, id, me.id, { role: 'ADMIN' });
      await this.change(tx, id, userId, { role });
      return [await this.say(tx, place, me.id, { type: 'role', userId, role })];
    });
    await this.told(id, said);
    return this.chats.read(me, id);
  }

  /** In a group for admins. In a chat of two, both may choose when messages disappear. */
  async settings(me: Actor, id: number, input: Settings) {
    const said = await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, id, me.id);
      if (place.chat.kind === 'GROUP') this.mustBeAdmin(place);
      else if (Object.keys(input).some((key) => key !== 'disappearDays')) throw notFound();
      else await this.messages.mayWrite(tx, place, me.id);
      const { chat } = place;
      await tx.chat.update({ where: { id }, data: input });
      const lines: Prisma.InputJsonObject[] = [];
      if (input.title !== undefined && input.title !== chat.title) lines.push({ type: 'title', title: input.title });
      if (input.about !== undefined && input.about !== chat.about) lines.push({ type: 'about' });
      if (input.disappearDays !== undefined && input.disappearDays !== chat.disappearDays) {
        lines.push({ type: 'disappear', days: input.disappearDays });
      }
      if (input.onlyAdminsWrite !== undefined && input.onlyAdminsWrite !== chat.onlyAdminsWrite) {
        lines.push({ type: 'only_admins', isOn: input.onlyAdminsWrite });
      }
      const messages: Message[] = [];
      for (const line of lines) messages.push(await this.say(tx, place, me.id, line));
      return messages;
    });
    await this.told(id, said);
    return this.chats.read(me, id);
  }

  // ---- Invite links

  async newLink(me: Actor, id: number, input: { days: number | null; uses: number | null }) {
    const code = randomToken().slice(0, 22);
    const expiresAt = input.days ? new Date(Date.now() + input.days * 86_400_000) : null;
    await this.asAdmin(me, id, async (tx) => {
      await tx.invite.deleteMany({ where: { chatId: id } });
      const data = { chatId: id, createdById: me.id, codeHash: digestBytes(code), usesLeft: input.uses, expiresAt };
      await tx.invite.create({ data });
    });
    return { code, expiresAt, usesLeft: input.uses };
  }

  async endLink(me: Actor, id: number): Promise<void> {
    await this.asAdmin(me, id, (tx) => tx.invite.deleteMany({ where: { chatId: id } }));
  }

  /** What a person sees before they join: the name and size of the group, and nothing of what was said. */
  async look(me: Actor, code: string) {
    await this.limits.use('lookup', me.id);
    const { chatId } = await this.invite(this.database, code);
    const chat = await this.database.chat.findUniqueOrThrow({
      where: { id: chatId! },
      select: { id: true, title: true, about: true, approveJoining: true },
    });
    const count = await this.database.member.count({ where: { chatId: chat.id, state: 'ACTIVE' } });
    return { ...chat, count };
  }

  async join(me: Actor, code: string) {
    await this.limits.use('lookup', me.id);
    const { id, said } = await this.database.write(async (tx) => {
      const { chatId } = await this.invite(tx, code);
      const id = chatId!;
      await tx.$queryRaw`SELECT id FROM chats WHERE id = ${id} FOR UPDATE`;
      const known = await tx.member.findUnique({ where: { chatId_userId: { chatId: id, userId: me.id } } });
      if (known?.state === 'ACTIVE' || known?.state === 'REQUESTED') return { id, said: [] };
      // Read again, now that nobody else can use it at the same moment.
      const invite = await this.invite(tx, code);
      if (invite.usesLeft !== null) {
        await tx.invite.update({ where: { id: invite.id }, data: { usesLeft: { decrement: 1 } } });
      }
      const chat = await tx.chat.findUniqueOrThrow({ where: { id } });
      await this.mustHaveRoom(tx, id, 1);
      // Whoever was taken out cannot walk back in with an old link.
      const mustAsk = chat.approveJoining || known?.state === 'REMOVED';
      await this.enter(tx, id, me.id, chat.lastNumber, mustAsk ? 'REQUESTED' : 'ACTIVE');
      if (mustAsk) return { id, said: [] };
      await this.newRound(tx, id);
      return { id, said: [await this.say(tx, await this.chats.lock(tx, id, me.id), me.id, { type: 'joined' })] };
    });
    await this.told(id, said);
    return this.chats.read(me, id);
  }

  async letIn(me: Actor, id: number, userId: number) {
    const said = await this.asAdmin(me, id, async (tx, place) => {
      if ((await this.memberOf(tx, id, userId)).state !== 'REQUESTED') throw new Problem('not_waiting', 409);
      await this.mustHaveRoom(tx, id, 1);
      await this.enter(tx, id, userId, place.chat.lastNumber, 'ACTIVE');
      await this.newRound(tx, id);
      return [await this.say(tx, place, me.id, { type: 'added', userIds: [userId] })];
    });
    await this.told(id, said);
    return this.chats.read(me, id);
  }

  private async invite(tx: Tx, code: string): Promise<Invite> {
    const invite = await tx.invite.findUnique({ where: { codeHash: digestBytes(code), endedAt: null } });
    const isOver = !invite?.chatId || invite.usesLeft === 0 || (invite.expiresAt && invite.expiresAt <= new Date());
    if (isOver) throw new Problem('link_ended', 410);
    return invite;
  }

  // ---- Inside a transaction, with the chat locked

  private async bring(tx: Tx, place: Place, myId: number, userIds: number[]) {
    const id = place.chat.id;
    const inside = await tx.member.findMany({ where: { chatId: id, state: 'ACTIVE' }, select: { userId: true } });
    const known = new Set(inside.map(({ userId }) => userId));
    const wanted = [...new Set(userIds)].filter((userId) => !known.has(userId));
    const allowed: number[] = [];
    for (const userId of wanted) if (await this.people.maySee(myId, userId, 'addToGroups', tx)) allowed.push(userId);
    const refused = wanted.filter((userId) => !allowed.includes(userId));
    if (!allowed.length) return { refused, said: [] };
    await this.mustHaveRoom(tx, id, allowed.length);
    const { lastNumber } = await tx.chat.findUniqueOrThrow({ where: { id }, select: { lastNumber: true } });
    for (const userId of allowed) await this.enter(tx, id, userId, lastNumber, 'ACTIVE');
    await this.newRound(tx, id);
    return { refused, said: [await this.say(tx, place, myId, { type: 'added', userIds: allowed })] };
  }

  /** They read from here on: what was said before belongs to those who were there. */
  private async enter(tx: Tx, chatId: number, userId: number, from: number, state: 'ACTIVE' | 'REQUESTED') {
    const fresh = {
      state,
      role: 'MEMBER' as const,
      fromNumber: from,
      toNumber: null,
      deliveredTo: from,
      readTo: from,
      joinedAt: new Date(),
    };
    await tx.member.upsert({
      where: { chatId_userId: { chatId, userId } },
      create: { chatId, userId, ...fresh },
      update: fresh,
    });
  }

  /** The line that says so is the last thing they read. */
  private async takeOut(tx: Tx, place: Place, userId: number, myId: number): Promise<Message[]> {
    const id = place.chat.id;
    const { role } = await this.memberOf(tx, id, userId);
    const isLeaving = userId === myId;
    const last = await this.say(tx, place, myId, isLeaving ? { type: 'left' } : { type: 'removed', userId });
    const state = isLeaving ? ('LEFT' as const) : ('REMOVED' as const);
    await this.change(tx, id, userId, { state, role: 'MEMBER', toNumber: last.number });
    await this.newRound(tx, id);
    if (role !== 'OWNER') return [last];
    // A group never stays without an owner: the longest-serving admin, or else the longest-serving member.
    const [next] = await tx.member.findMany({
      where: { chatId: id, state: 'ACTIVE' },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }, { userId: 'asc' }],
      take: 1,
    });
    if (!next) return [last];
    await this.change(tx, id, next.userId, { role: 'OWNER' });
    return [last, await this.say(tx, place, null, { type: 'role', userId: next.userId, role: 'OWNER' })];
  }

  private say = (tx: Tx, place: Place, senderId: number | null, details: Prisma.InputJsonObject) =>
    this.messages.write(tx, place, { senderId, clientId: randomUUID(), kind: 'SYSTEM', details });

  private change = (tx: Tx, chatId: number, userId: number, data: Prisma.MemberUpdateInput) =>
    tx.member.update({ where: { chatId_userId: { chatId, userId } }, data });

  private newRound = (tx: Tx, id: number) => tx.chat.update({ where: { id }, data: { keyRound: { increment: 1 } } });

  private async memberOf(tx: Tx, chatId: number, userId: number) {
    const member = await tx.member.findUnique({ where: { chatId_userId: { chatId, userId } } });
    if (!member) throw notFound();
    return member;
  }

  private async mustHaveRoom(tx: Tx, chatId: number, more: number): Promise<void> {
    const count = await tx.member.count({ where: { chatId, state: 'ACTIVE' } });
    if (count + more > mostMembers) throw new Problem('group_full', 409);
  }

  private async group(tx: Tx, id: number, userId: number): Promise<Place> {
    const place = await this.chats.lock(tx, id, userId);
    if (place.chat.kind !== 'GROUP') throw notFound();
    return place;
  }

  mustBeAdmin({ mine }: Place): void {
    if (mine.state !== 'ACTIVE') throw notFound();
    if (mine.role === 'MEMBER') throw new Problem('only_admins', 403);
  }

  asAdmin<T>(me: Actor, id: number, work: (tx: Tx, place: Place) => Promise<T>): Promise<T> {
    return this.database.write(async (tx) => {
      const place = await this.group(tx, id, me.id);
      this.mustBeAdmin(place);
      return work(tx, place);
    });
  }

  private async told(id: number, said: Message[], alsoTell: number[] = []): Promise<void> {
    await this.chats.changed(id, alsoTell);
    for (const message of said) await this.messages.tell(message);
  }
}
