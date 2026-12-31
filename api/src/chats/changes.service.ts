import { Injectable } from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { notFound, Problem } from '../common/problem.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import { FileStore } from '../files/file.store.js';
import type { Message } from '../generated/prisma/client.js';
import { LiveService } from '../live/live.service.js';
import { ChatsService, type Place } from './chats.service.js';
import type { Locked } from './locked.js';
import { MessagesService, showMessage, withExtras } from './messages.service.js';

const editable = 60 * 60_000;
const furthest = 366 * 86_400_000;
type Kind = 'EDITED' | 'DELETED' | 'REACTION' | 'PINNED' | 'VOTE' | 'PROMISE';
export type PromiseState = 'OPEN' | 'DONE' | 'DROPPED';

/**
 * What happens to a message after it was sent. Each change gets the next change number of its chat, so a device
 * that was away asks "what changed since 41?" and need not look at everything again.
 */
@Injectable()
export class ChangesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly chats: ChatsService,
    private readonly messages: MessagesService,
    private readonly store: FileStore,
    private readonly live: LiveService,
    private readonly limits: Limits,
  ) {}

  edit(me: Actor, chatId: number, number: number, input: { keyRound: number; body: Locked }) {
    return this.change(me, chatId, number, 'EDITED', async (tx, place, message) => {
      if (message.senderId !== me.id || message.kind !== 'MESSAGE') throw new Problem('not_yours', 403);
      if (Date.now() - message.sentAt.getTime() > editable) throw new Problem('too_late', 409);
      await this.messages.mayWrite(tx, place, me.id);
      this.messages.mustKnowRound(place, input.keyRound);
      const data = { bodyLocked: JSON.stringify(input.body), editedAt: new Date() };
      await tx.message.update({ where: { chatId_number: { chatId, number } }, data });
    });
  }

  /** For everyone. What it said and its files are gone from the server, and only the empty place stays. */
  async remove(me: Actor, chatId: number, number: number) {
    let paths: string[] = [];
    const answer = await this.change(me, chatId, number, 'DELETED', async (tx, { chat, mine }, message) => {
      const isMine = message.senderId === me.id;
      if (!isMine && (chat.kind !== 'GROUP' || mine.role === 'MEMBER')) throw new Problem('not_yours', 403);
      if (message.kind === 'SYSTEM' || message.kind === 'CALL') throw new Problem('not_yours', 403);
      const place = { chatId, messageNumber: number };
      paths = (await tx.file.findMany({ where: place, select: { path: true } })).map(({ path }) => path);
      await tx.file.deleteMany({ where: place });
      await tx.reaction.deleteMany({ where: place });
      await tx.pin.deleteMany({ where: place });
      await tx.star.deleteMany({ where: place });
      await tx.pollVote.deleteMany({ where: place });
      await tx.pledge.deleteMany({ where: place });
      const data = { bodyLocked: null, deletedAt: new Date() };
      await tx.message.update({ where: { chatId_number: { chatId, number } }, data });
    });
    await this.store.remove(paths);
    return answer;
  }

  /** One reaction for each person. It is locked too: the server sees that I reacted, and not how. */
  react(me: Actor, chatId: number, number: number, input: { keyRound: number; emoji: Locked | null }) {
    return this.change(me, chatId, number, 'REACTION', async (tx, place, message) => {
      if (message.kind === 'SYSTEM') throw new Problem('not_yours', 403);
      if (place.chat.kind !== 'GROUP') await this.messages.mayWrite(tx, place, me.id);
      const key = { chatId, messageNumber: number, userId: me.id };
      if (!input.emoji) return void (await tx.reaction.deleteMany({ where: key }));
      this.messages.mustKnowRound(place, input.keyRound);
      const emojiLocked = JSON.stringify(input.emoji);
      if (emojiLocked.length > 4096) throw new Problem('too_large', 413);
      await tx.reaction.upsert({
        where: { chatId_messageNumber_userId: key },
        create: { ...key, emojiLocked },
        update: { emojiLocked },
      });
    });
  }

  pin(me: Actor, chatId: number, number: number, isPinned: boolean) {
    return this.change(me, chatId, number, 'PINNED', async (tx, place) => {
      await this.messages.mayWrite(tx, place, me.id);
      const place_ = { chatId, messageNumber: number };
      if (!isPinned) return void (await tx.pin.deleteMany({ where: place_ }));
      if ((await tx.pin.count({ where: { chatId } })) >= 10) throw new Problem('too_many_pins', 409);
      await tx.pin.createMany({ data: { ...place_, pinnedById: me.id }, skipDuplicates: true });
    });
  }

  /** The server sees which numbers were chosen. What they stand for is inside the locked message. */
  vote(me: Actor, chatId: number, number: number, choices: number[]) {
    return this.change(me, chatId, number, 'VOTE', async (tx, place, message) => {
      if (message.kind !== 'POLL') throw new Problem('not_a_poll', 409);
      if (place.chat.kind !== 'GROUP') await this.messages.mayWrite(tx, place, me.id);
      const key = { chatId, messageNumber: number, userId: me.id };
      await tx.pollVote.deleteMany({ where: key });
      await tx.pollVote.createMany({ data: [...new Set(choices)].map((choice) => ({ ...key, choice })) });
    });
  }

  /**
   * I will do what this message says, by this time. Asked again, it moves my own promise to another time.
   * Nobody promises for somebody else, and a message has one promise at a time.
   */
  promise(me: Actor, chatId: number, number: number, dueAt: Date) {
    return this.change(me, chatId, number, 'PROMISE', async (tx, place, message) => {
      if (message.kind !== 'MESSAGE') throw new Problem('not_yours', 403);
      await this.messages.mayWrite(tx, place, me.id);
      if (dueAt.getTime() <= Date.now()) throw new Problem('check_fields', 422, { dueAt: 'too_small' });
      if (dueAt.getTime() > Date.now() + furthest) throw new Problem('check_fields', 422, { dueAt: 'too_big' });
      if (message.disappearsAt && message.disappearsAt < dueAt) throw new Problem('disappears_first', 409);
      const key = { chatId, messageNumber: number };
      const known = await tx.pledge.findUnique({ where: { chatId_messageNumber: key } });
      if (known && known.ownerId !== me.id && !known.droppedAt) {
        // Whoever left will not do it any more.
        const owner = await tx.member.findUnique({ where: { chatId_userId: { chatId, userId: known.ownerId } } });
        if (known.doneAt || owner?.state === 'ACTIVE') throw new Problem('already_promised', 409);
      }
      const data = { ownerId: me.id, dueAt, doneAt: null, droppedAt: null, remindedAt: null };
      await tx.pledge.upsert({ where: { chatId_messageNumber: key }, create: { ...key, ...data }, update: data });
    });
  }

  /** Done, taken back, or open again after a wrong press. Only by whoever promised. */
  settle(me: Actor, chatId: number, number: number, state: PromiseState) {
    return this.change(me, chatId, number, 'PROMISE', async (tx) => {
      const key = { chatId_messageNumber: { chatId, messageNumber: number } };
      const known = await tx.pledge.findUnique({ where: key });
      if (!known) throw notFound();
      if (known.ownerId !== me.id) throw new Problem('not_yours', 403);
      const now = new Date();
      const data = { doneAt: state === 'DONE' ? now : null, droppedAt: state === 'DROPPED' ? now : null };
      await tx.pledge.update({ where: key, data });
    });
  }

  /** For me only, on all my devices. */
  async star(me: Actor, chatId: number, number: number, isOn: boolean): Promise<void> {
    await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, chatId, me.id);
      await this.messages.mustSee(tx, place, number);
      const key = { userId: me.id, chatId, messageNumber: number };
      if (isOn) await tx.star.createMany({ data: key, skipDuplicates: true });
      else await tx.star.deleteMany({ where: key });
    });
    this.live.toUsers([me.id], 'star', { chatId, number, isOn });
  }

  private async change(
    me: Actor,
    chatId: number,
    number: number,
    kind: Kind,
    work: (tx: Tx, place: Place, message: Message) => Promise<void>,
  ) {
    await this.limits.use('message', me.id);
    const row = await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, chatId, me.id);
      if (place.mine.state !== 'ACTIVE') throw new Problem('cannot_write', 403);
      await work(tx, place, await this.messages.mustSee(tx, place, number));
      const { lastChange } = await tx.chat.update({ where: { id: chatId }, data: { lastChange: { increment: 1 } } });
      await tx.chatChange.create({ data: { chatId, number: lastChange, kind, messageNumber: number, userId: me.id } });
      return tx.message.update({
        where: { chatId_number: { chatId, number } },
        data: { version: { increment: 1 } },
        include: withExtras,
      });
    });
    await this.messages.tell(row);
    return showMessage(row);
  }
}
