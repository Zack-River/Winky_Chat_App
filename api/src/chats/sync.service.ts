import { Injectable } from '@nestjs/common';
import type { Actor } from '../auth/actor.js';
import { DatabaseService } from '../database/database.service.js';
import { ChatsService } from './chats.service.js';
import { showMessage } from './messages.service.js';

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
    let room = most;
    let more = false;
    for (const { id, lastNumber, mine } of chats) {
      const first = Math.max(mine.fromNumber, mine.clearedTo);
      const has = have[id]?.[0] ?? -1;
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
    const rows = wanted.length
      ? await this.database.message.findMany({ where: { OR: wanted }, orderBy: [{ chatId: 'asc' }, { number: 'asc' }] })
      : [];
    return { chats, messages: rows.map(showMessage), from, more };
  }
}
