import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { AccountService } from '../account/account.service.js';
import type { Actor } from '../auth/actor.js';
import { AppConfig } from '../config.js';
import { DatabaseService } from '../database/database.service.js';
import type { Pledge } from '../generated/prisma/client.js';
import { window } from './chats.service.js';
import { isThere, showMessage, withExtras } from './messages.service.js';

const most = 500;
const isOpen = { doneAt: null, droppedAt: null };

/**
 * Promises that are still open, and the reminder at their time. Making and ending one is a change of its message,
 * so that is in ChangesService. The server knows who promised and by when, and not what.
 */
@Injectable()
export class PromisesService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  /** Hear when the time of an open promise has come. Each one is heard once. */
  readonly onDue: ((row: Pledge) => Promise<unknown>)[] = [];
  private readonly logger = new Logger('Promises');
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly account: AccountService,
  ) {}

  onApplicationBootstrap(): void {
    this.account.onDelete.push((tx, ownerId) => tx.pledge.deleteMany({ where: { ownerId } }));
    if (this.config.runJobs) this.timer = setInterval(() => void this.round(), 5000);
  }

  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  /** Whole messages, because a device may not hold one from long ago. The next to come first. */
  async list(me: Actor) {
    const members = await this.database.member.findMany({ where: { userId: me.id, state: 'ACTIVE' } });
    if (!members.length) return [];
    const open = await this.database.pledge.findMany({
      where: {
        ...isOpen,
        OR: members.map((mine) => ({ chatId: mine.chatId, messageNumber: window(mine) })),
        message: { deletedAt: null, ...isThere() },
      },
      include: { message: { include: withExtras } },
      orderBy: [{ dueAt: 'asc' }, { chatId: 'asc' }, { messageNumber: 'asc' }],
      take: most,
    });
    return open.map(({ message }) => showMessage(message));
  }

  /** Reminds of what is due. Several servers may do this at once: marking a promise lets one of them have it. */
  round(): Promise<void> {
    this.running ??= this.remind()
      .catch((error) => this.logger.error(error))
      .finally(() => (this.running = undefined));
    return this.running;
  }

  private async remind(): Promise<void> {
    const rows = await this.database.pledge.updateManyAndReturn({
      where: { ...isOpen, remindedAt: null, dueAt: { lte: new Date() }, message: { deletedAt: null, ...isThere() } },
      data: { remindedAt: new Date() },
    });
    await Promise.allSettled(rows.flatMap((row) => this.onDue.map((hear) => hear(row))));
  }
}
