import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AccountService } from '../account/account.service.js';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { notFound, Problem } from '../common/problem.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import type { Chat, Member, Prisma } from '../generated/prisma/client.js';
import { LiveService } from '../live/live.service.js';
import { card, PeopleService, showCard } from '../people/people.service.js';

const withMembers = {
  members: { include: { user: { select: { ...card, readReceipts: true } } }, orderBy: { joinedAt: 'asc' } },
} satisfies Prisma.ChatInclude;
type FullChat = Prisma.ChatGetPayload<{ include: typeof withMembers }>;

export interface Place {
  chat: Chat;
  mine: Member;
}

/** What one person may read of a chat: after they came in and what they cleared, up to when they left. */
export const window = ({ fromNumber, clearedTo, toNumber }: Member) => ({
  gt: Math.max(fromNumber, clearedTo),
  ...(toNumber === null ? {} : { lte: toNumber }),
});

@Injectable()
export class ChatsService implements OnModuleInit {
  /** Hear when a chat or its members changed, after it is stored. */
  readonly onChanged: ((chatId: number) => Promise<unknown>)[] = [];

  constructor(
    private readonly database: DatabaseService,
    private readonly people: PeopleService,
    private readonly live: LiveService,
    private readonly limits: Limits,
    private readonly account: AccountService,
  ) {}

  onModuleInit(): void {
    // Chats of two stay readable for the other person. Nobody can write there any more.
    this.account.onDelete.push(
      (tx, userId) =>
        tx.$executeRaw`UPDATE members m SET state = 'LEFT', to_number = GREATEST(c.last_number, m.from_number)
        FROM chats c WHERE c.id = m.chat_id AND m.user_id = ${userId} AND m.state IN ('ACTIVE', 'REQUESTED') AND c.kind <> 'GROUP'`,
    );
  }

  async list(me: Actor) {
    const chats = await this.database.chat.findMany({
      where: { members: { some: { userId: me.id } } },
      include: withMembers,
      orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
      take: 1000,
    });
    return chats.map((chat) => this.show(chat, me.id));
  }

  async read(me: Actor, id: number) {
    const chat = await this.database.chat.findFirst({
      where: { id, members: { some: { userId: me.id } } },
      include: withMembers,
    });
    if (!chat) throw notFound();
    return this.show(chat, me.id);
  }

  /** The one chat with a person, made when it is first opened. With myself it holds my notes. */
  async openDirect(me: Actor, userId: number) {
    const kind = userId === me.id ? 'SELF' : 'DIRECT';
    const [low, high] = [Math.min(me.id, userId), Math.max(me.id, userId)];
    const id = await this.database.write(async (tx) => {
      const other = await tx.user.findUnique({ where: { id: userId, deletedAt: null, suspendedAt: null } });
      if (!other) throw notFound();
      if (await this.people.areApart(me.id, userId, tx)) throw new Problem('cannot_write', 403);
      const pairKey = `${low}:${high}`;
      const known = await tx.chat.findUnique({ where: { pairKey } });
      if (known) {
        // Someone who refused the chat before, and opens it now, is in it again.
        await tx.member.updateMany({
          where: { chatId: known.id, userId: me.id, state: { not: 'ACTIVE' } },
          data: { state: 'ACTIVE', toNumber: null },
        });
        return known.id;
      }
      await this.limits.use('newChat', me.id);
      const knowsMe = kind === 'SELF' || (await tx.contact.count({ where: { userId, contactId: me.id } })) > 0;
      const ids = [...new Set([low, high])];
      // Both may open it at the same moment. The unique pair lets only one chat exist.
      const made = await tx.chat.createManyAndReturn({
        data: { kind, pairKey, createdById: me.id },
        skipDuplicates: true,
      });
      if (!made.length) return (await tx.chat.findUniqueOrThrow({ where: { pairKey } })).id;
      await tx.member.createMany({
        data: ids.map((one) => ({
          chatId: made[0].id,
          userId: one,
          state: one === me.id || knowsMe ? ('ACTIVE' as const) : ('REQUESTED' as const),
        })),
      });
      return made[0].id;
    });
    return this.read(me, id);
  }

  /** Lets a stranger in. They become a contact, so the next chat needs no request. */
  async accept(me: Actor, id: number) {
    await this.database.write(async (tx) => {
      const { chat, mine } = await this.lock(tx, id, me.id);
      if (chat.kind !== 'DIRECT' || mine.state !== 'REQUESTED') throw new Problem('not_waiting', 409);
      await tx.member.update({
        where: { chatId_userId: { chatId: id, userId: me.id } },
        data: { state: 'ACTIVE' },
      });
      const other = await tx.member.findFirstOrThrow({ where: { chatId: id, userId: { not: me.id } } });
      await tx.contact.createMany({ data: { userId: me.id, contactId: other.userId }, skipDuplicates: true });
    });
    await this.changed(id);
    return this.read(me, id);
  }

  async refuse(me: Actor, id: number): Promise<void> {
    await this.database.write(async (tx) => {
      const { chat, mine } = await this.lock(tx, id, me.id);
      if (chat.kind !== 'DIRECT' || mine.state !== 'REQUESTED') throw new Problem('not_waiting', 409);
      await tx.member.update({
        where: { chatId_userId: { chatId: id, userId: me.id } },
        data: { state: 'LEFT', toNumber: chat.lastNumber },
      });
    });
    await this.changed(id);
  }

  /** How the chat looks for me only. */
  async arrange(
    me: Actor,
    id: number,
    input: { mutedUntil?: Date | null; isPinned?: boolean; isArchived?: boolean; clear?: boolean },
  ) {
    await this.database.write(async (tx) => {
      const { chat, mine } = await this.lock(tx, id, me.id);
      const now = new Date();
      await tx.member.update({
        where: { chatId_userId: { chatId: id, userId: me.id } },
        data: {
          mutedUntil: input.mutedUntil,
          pinnedAt: input.isPinned === undefined ? undefined : input.isPinned ? now : null,
          archivedAt: input.isArchived === undefined ? undefined : input.isArchived ? now : null,
          clearedTo: input.clear ? (mine.toNumber ?? chat.lastNumber) : undefined,
        },
      });
    });
    this.live.toUsers([me.id], 'chat', { chatId: id });
    return this.read(me, id);
  }

  /** How far this person's devices received and read. One mark for each member, however many messages. */
  async mark(me: Actor, id: number, { delivered = 0, read = 0 }: { delivered?: number; read?: number }): Promise<void> {
    const [row] = await this.database.$queryRaw<{ delivered_to: number; read_to: number }[]>`
      UPDATE members m SET
        delivered_to = LEAST(COALESCE(m.to_number, c.last_number), GREATEST(m.delivered_to, ${delivered}::int, ${read}::int)),
        read_to = LEAST(COALESCE(m.to_number, c.last_number), GREATEST(m.read_to, ${read}::int))
      FROM chats c
      WHERE c.id = m.chat_id AND m.chat_id = ${id} AND m.user_id = ${me.id}
        AND (m.delivered_to < LEAST(c.last_number, GREATEST(${delivered}::int, ${read}::int)) OR m.read_to < LEAST(c.last_number, ${read}::int))
      RETURNING m.delivered_to, m.read_to`;
    if (!row) return;
    const members = await this.database.member.findMany({
      where: { chatId: id },
      select: { userId: true, state: true, user: { select: { readReceipts: true } } },
    });
    const shows = members.find(({ userId }) => userId === me.id)!;
    const news = { chatId: id, userId: me.id, deliveredTo: row.delivered_to };
    this.live.toUsers([me.id], 'marks', { ...news, readTo: row.read_to }, me.deviceId);
    // A person who has not accepted yet gives no sign of having read.
    if (shows.state === 'REQUESTED') return;
    const others = members.filter(({ userId, state }) => userId !== me.id && state === 'ACTIVE');
    const both = others.filter(({ user }) => user.readReceipts && shows.user.readReceipts);
    this.live.toUsers(
      both.map(({ userId }) => userId),
      'marks',
      { ...news, readTo: row.read_to },
    );
    this.live.toUsers(
      others.filter((one) => !both.includes(one)).map(({ userId }) => userId),
      'marks',
      news,
    );
  }

  /** Holds the chat until the transaction ends. Everything that changes a chat takes turns here. */
  async lock(tx: Tx, id: number, userId: number): Promise<Place> {
    const [chat] = await tx.$queryRaw<Chat[]>`
      SELECT id, kind::text, pair_key AS "pairKey", title, about, photo_path AS "photoPath", last_number AS "lastNumber",
        last_change AS "lastChange", key_round AS "keyRound", only_admins_write AS "onlyAdminsWrite",
        approve_joining AS "approveJoining", disappear_days AS "disappearDays", created_by AS "createdById",
        created_at AS "createdAt", last_message_at AS "lastMessageAt"
      FROM chats WHERE id = ${id} FOR UPDATE`;
    // Read only now. In one question with the lock it could be what was true before the wait.
    const mine = chat && (await tx.member.findUnique({ where: { chatId_userId: { chatId: id, userId } } }));
    if (!mine) throw notFound();
    return { chat, mine };
  }

  /** Tells every member to read the chat again. */
  async changed(id: number, alsoTell: number[] = []): Promise<void> {
    const members = await this.database.member.findMany({
      where: { chatId: id, state: { in: ['ACTIVE', 'REQUESTED'] } },
      select: { userId: true },
    });
    this.live.toUsers([...members.map(({ userId }) => userId), ...alsoTell], 'chat', { chatId: id });
    await Promise.allSettled(this.onChanged.map((hear) => hear(id)));
  }

  show(chat: FullChat, myId: number) {
    const mine = chat.members.find(({ userId }) => userId === myId)!;
    const isGroup = chat.kind === 'GROUP';
    // Who only asked to join sees the group's name, and nothing else.
    const isOutside = isGroup && mine.state === 'REQUESTED';
    const mayRead = mine.user.readReceipts;
    return {
      id: chat.id,
      kind: chat.kind,
      title: chat.title,
      about: chat.about,
      photo: chat.photoPath && chat.photoPath.slice(-12),
      lastNumber: isOutside ? mine.fromNumber : (mine.toNumber ?? chat.lastNumber),
      lastChange: chat.lastChange,
      lastMessageAt: chat.lastMessageAt,
      keyRound: chat.keyRound,
      onlyAdminsWrite: chat.onlyAdminsWrite,
      approveJoining: chat.approveJoining,
      disappearDays: chat.disappearDays,
      mine: {
        role: mine.role,
        state: mine.state,
        fromNumber: mine.fromNumber,
        toNumber: mine.toNumber,
        deliveredTo: mine.deliveredTo,
        readTo: mine.readTo,
        clearedTo: mine.clearedTo,
        mutedUntil: mine.mutedUntil,
        pinnedAt: mine.pinnedAt,
        archivedAt: mine.archivedAt,
      },
      members: chat.members
        // Who left sees the people of their time, not those who came later.
        .filter((one) => one === mine || !isGroup || (!isOutside && one.fromNumber <= (mine.toNumber ?? Infinity)))
        // Who asks to join is the admins' business, and who has not accepted a chat yet is only "waiting".
        .filter((one) => !isGroup || one.state !== 'REQUESTED' || mine.role !== 'MEMBER' || one === mine)
        .map(({ user: { readReceipts, ...person }, ...one }) => ({
          person: showCard(person),
          role: one.role,
          state: one.state === 'REMOVED' ? 'LEFT' : one.state,
          deliveredTo: one.state === 'REQUESTED' && one.userId !== myId ? 0 : one.deliveredTo,
          readTo: one.userId === myId || (mayRead && readReceipts && one.state !== 'REQUESTED') ? one.readTo : null,
        })),
    };
  }
}
