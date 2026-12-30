import { Injectable } from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { DatabaseService } from '../database/database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ChatsService } from './chats.service.js';
import { isThere, showMessage, withExtras } from './messages.service.js';

/** More than this was missed: the device gets the newest page, and the rest as the person scrolls up. */
const long = 500;
const page = 50;
const most = 1000;

/** Everything one device missed, in one question. */
@Injectable()
export class SyncService {
  constructor(
    private readonly database: DatabaseService,
    private readonly chats: ChatsService,
  ) {}

  /** `have` holds the last message number and the last change that this device has of each chat. */
  async since(me: Actor, have: Record<string, [number, number]>) {
    const chats = await this.chats.list(me);
    const from: Record<number, number> = {};
    const wanted: { chatId: number; number: { gt: number; lte: number } }[] = [];
    const changedIn: Prisma.Sql[] = [];
    let room = most;
    let more = false;
    for (const { id, kind, lastNumber, lastChange, mine } of chats) {
      if (kind === 'GROUP' && mine.state === 'REQUESTED') continue;
      const first = Math.max(mine.fromNumber, mine.clearedTo);
      const [has, change] = have[id] ?? [-1, 0];
      if (has >= 0 && lastChange > change) {
        const last = Math.min(has, lastNumber);
        changedIn.push(
          Prisma.sql`(chat_id = ${id} AND number > ${change} AND message_number > ${first} AND message_number <= ${last})`,
        );
      }
      let after = Math.max(has, first);
      if (lastNumber <= after) continue;
      if (lastNumber - after > long || has < 0) {
        after = Math.max(first, lastNumber - page);
        from[id] = after + 1;
      }
      if (lastNumber - after > room) {
        more = true;
        delete from[id];
        continue;
      }
      room -= lastNumber - after;
      wanted.push({ chatId: id, number: { gt: after, lte: lastNumber } });
    }
    const [messages, changed, stars] = await Promise.all([
      this.read(wanted),
      this.changed(changedIn),
      this.database.star.findMany({ where: { userId: me.id }, select: { chatId: true, messageNumber: true } }),
    ]);
    return { chats, messages, changed, from, more, stars: stars.map((star) => [star.chatId, star.messageNumber]) };
  }

  private async read(wanted: Prisma.MessageWhereInput[]) {
    if (!wanted.length) return [];
    const rows = await this.database.message.findMany({
      where: { AND: [{ OR: wanted }, isThere()] },
      include: withExtras,
      orderBy: [{ chatId: 'asc' }, { number: 'asc' }],
    });
    return rows.map(showMessage);
  }

  private async changed(where: Prisma.Sql[]) {
    if (!where.length) return [];
    const rows = await this.database.$queryRaw<{ chat_id: number; message_number: number }[]>`
      SELECT DISTINCT chat_id, message_number FROM chat_changes WHERE ${Prisma.join(where, ' OR ')}`;
    return this.read(rows.map((row) => ({ chatId: row.chat_id, number: row.message_number })));
  }
}
