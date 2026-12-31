import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { id } from '../common/input.js';
import { notFound, Problem } from '../common/problem.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import type { Message, Prisma } from '../generated/prisma/client.js';
import type { MessageKind } from '../generated/prisma/enums.js';
import { LiveService } from '../live/live.service.js';
import { PeopleService } from '../people/people.service.js';
import { ChatsService, type Place, window } from './chats.service.js';
import type { Locked } from './locked.js';

/** How many messages a stranger may write before the other person answers. */
const beforeAccepted = 3;

export interface Sending {
  clientId: string;
  kind: 'MESSAGE' | 'WINK' | 'POLL';
  keyRound: number;
  body: Locked | null;
  replyTo: number | null;
  files: string[];
}

/** What others added to a message. */
export const withExtras = {
  reactions: { select: { userId: true, emojiLocked: true }, orderBy: { createdAt: 'asc' } },
  pollVotes: { select: { userId: true, choice: true }, orderBy: [{ choice: 'asc' }, { userId: 'asc' }] },
  pins: { select: { chatId: true } },
  promises: { select: { ownerId: true, dueAt: true, doneAt: true, droppedAt: true } },
} satisfies Prisma.MessageInclude;
type Extras = Partial<Pick<Prisma.MessageGetPayload<{ include: typeof withExtras }>, keyof typeof withExtras>>;

/** Leaves out messages whose time is over, even before the cleaning round takes them. */
export const isThere = () =>
  ({ OR: [{ disappearsAt: null }, { disappearsAt: { gt: new Date() } }] }) satisfies Prisma.MessageWhereInput;

/** Whether this person may read this message. */
export function sees({ chat, mine }: Place, message: Message): boolean {
  const { gt, lte = Infinity } = window(mine);
  const isIn = message.number > gt && message.number <= lte && !(chat.kind === 'GROUP' && mine.state === 'REQUESTED');
  return isIn && !message.deletedAt && !(message.disappearsAt && message.disappearsAt <= new Date());
}

export const showMessage = (row: Message & Extras) => ({
  chatId: row.chatId,
  number: row.number,
  senderId: row.senderId,
  deviceId: row.deviceId,
  clientId: row.clientId,
  kind: row.kind,
  body: row.bodyLocked === null ? null : (JSON.parse(row.bodyLocked) as Locked),
  details: row.details,
  replyTo: row.replyTo,
  version: row.version,
  sentAt: row.sentAt,
  editedAt: row.editedAt,
  isDeleted: row.deletedAt !== null,
  disappearsAt: row.disappearsAt,
  reactions: (row.reactions ?? []).map((one) => ({ userId: one.userId, emoji: JSON.parse(one.emojiLocked) as Locked })),
  votes: (row.pollVotes ?? []).map(({ userId, choice }) => ({ userId, choice })),
  isPinned: !!row.pins?.length,
  promise: row.promises?.[0] ?? null,
});

const Typing = z.object({ chatId: id });

@Injectable()
export class MessagesService implements OnModuleInit {
  /** Hear of every new message, after it is stored and told. */
  readonly onTold: ((message: Message) => void)[] = [];

  constructor(
    private readonly database: DatabaseService,
    private readonly chats: ChatsService,
    private readonly people: PeopleService,
    private readonly live: LiveService,
    private readonly limits: Limits,
  ) {}

  onModuleInit(): void {
    this.live.hear('typing', async (_socket, me, data) => {
      const { chatId } = Typing.parse(data);
      const members = await this.database.member.findMany({
        where: { chatId, state: 'ACTIVE' },
        select: { userId: true },
      });
      const others = members.map(({ userId }) => userId).filter((one) => one !== me.id);
      const isIn = others.length < members.length;
      if (!isIn || (others.length === 1 && (await this.people.areApart(me.id, others[0])))) return;
      this.live.toUsers(others, 'typing', { chatId, userId: me.id });
    });
  }

  /**
   * Gives the message the next number of its chat. The chat's row is held while that happens, so everyone sees
   * one order. The device names each message itself: sent twice, it is stored once and gets the same answer.
   */
  async send(me: Actor, chatId: number, input: Sending) {
    await this.limits.use('message', me.id);
    const result = await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, chatId, me.id);
      const before = await tx.message.findUnique({
        where: { chatId_clientId: { chatId, clientId: input.clientId } },
        include: withExtras,
      });
      if (before) {
        if (before.senderId !== me.id) throw new Problem('already_exists', 409);
        return { message: before, isNew: false };
      }
      await this.mayWrite(tx, place, me.id);
      this.mustKnowRound(place, input.keyRound);
      if (input.replyTo !== null) await this.mustSee(tx, place, input.replyTo);
      const message = await this.write(tx, place, {
        senderId: me.id,
        deviceId: me.deviceId,
        clientId: input.clientId,
        kind: input.kind,
        bodyLocked: input.body && JSON.stringify(input.body),
        replyTo: input.replyTo,
      });
      if (input.files.length) {
        const mine = { id: { in: input.files }, ownerId: me.id, chatId, messageNumber: null };
        const { count } = await tx.file.updateMany({ where: mine, data: { messageNumber: message.number } });
        if (count !== new Set(input.files).size) throw new Problem('file_missing', 422);
      }
      return { message, isNew: true };
    });
    if (result.isNew) await this.tell(result.message, me.deviceId);
    return showMessage(result.message);
  }

  /** The next number. Call it with the chat locked. A message sent later says nothing about what its writer has read. */
  async write(
    tx: Tx,
    { chat }: Pick<Place, 'chat'>,
    data: Omit<Prisma.MessageUncheckedCreateInput, 'chatId' | 'number' | 'keyRound' | 'kind'> & { kind: MessageKind },
    hasRead = true,
  ): Promise<Message> {
    const now = new Date();
    const { lastNumber } = await tx.chat.update({
      where: { id: chat.id },
      data: { lastNumber: { increment: 1 }, lastMessageAt: now },
      select: { lastNumber: true },
    });
    const disappearsAt = chat.disappearDays ? new Date(now.getTime() + chat.disappearDays * 86_400_000) : null;
    const message = await tx.message.create({
      data: { ...data, chatId: chat.id, number: lastNumber, keyRound: chat.keyRound, sentAt: now, disappearsAt },
    });
    if (data.senderId) {
      // Who writes has read what came before.
      await tx.member.updateMany({
        where: { chatId: chat.id, userId: data.senderId, ...(hasRead ? {} : { readTo: lastNumber - 1 }) },
        data: { deliveredTo: lastNumber, readTo: lastNumber },
      });
    }
    return message;
  }

  async tell(message: Message & Extras, exceptDevice?: number): Promise<void> {
    const members = await this.database.member.findMany({
      where: {
        chatId: message.chatId,
        fromNumber: { lt: message.number },
        // Whoever was just taken out still reads the line that says so.
        OR: [{ state: 'ACTIVE' }, { state: 'REQUESTED', chat: { kind: 'DIRECT' } }, { toNumber: message.number }],
      },
      select: { userId: true },
    });
    this.live.toUsers(
      members.map(({ userId }) => userId),
      'message',
      showMessage(message),
      exceptDevice,
    );
    for (const hear of this.onTold) hear(message);
  }

  /** One page, before or after a number. */
  async page(me: Actor, chatId: number, { before, after, size }: { before?: number; after?: number; size: number }) {
    const mine = await this.database.member.findUnique({
      where: { chatId_userId: { chatId, userId: me.id } },
      include: { chat: { select: { kind: true } } },
    });
    if (!mine || (mine.chat.kind === 'GROUP' && mine.state === 'REQUESTED')) throw notFound();
    const range = window(mine);
    const rows = await this.database.message.findMany({
      where: {
        chatId,
        number: { ...range, gt: Math.max(range.gt, after ?? 0), ...(before ? { lt: before } : {}) },
        ...isThere(),
      },
      include: withExtras,
      orderBy: { number: after === undefined ? 'desc' : 'asc' },
      take: size,
    });
    return (after === undefined ? rows.toReversed() : rows).map(showMessage);
  }

  /** A message I may see, or nothing. */
  async mustSee(tx: Tx, place: Place, number: number): Promise<Message> {
    const message = await tx.message.findUnique({ where: { chatId_number: { chatId: place.chat.id, number } } });
    if (!message || !sees(place, message)) throw notFound();
    return message;
  }

  /** Locked for members or devices that have changed since: the device looks again and locks it anew. */
  mustKnowRound({ chat: { keyRound } }: Place, known: number): void {
    if (known !== keyRound) throw new Problem('keys_changed', 409, undefined, { keyRound });
  }

  async mayWrite(tx: Tx, { chat, mine }: Place, myId: number): Promise<void> {
    if (mine.state !== 'ACTIVE') throw new Problem('cannot_write', 403);
    if (chat.kind === 'GROUP' && chat.onlyAdminsWrite && mine.role === 'MEMBER') throw new Problem('only_admins', 403);
    if (chat.kind !== 'DIRECT') return;
    const other = await tx.member.findFirstOrThrow({ where: { chatId: chat.id, userId: { not: myId } } });
    if (other.toNumber !== null || (await this.people.areApart(myId, other.userId, tx))) {
      throw new Problem('cannot_write', 403);
    }
    if (other.state === 'REQUESTED' && chat.lastNumber >= beforeAccepted) throw new Problem('wait_for_answer', 403);
  }
}
