import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { AccountService } from '../account/account.service.js';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { notFound, Problem } from '../common/problem.js';
import { AppConfig } from '../config.js';
import { DatabaseService } from '../database/database.service.js';
import type { ScheduledMessage } from '../generated/prisma/client.js';
import { LiveService } from '../live/live.service.js';
import { ChatsService } from './chats.service.js';
import type { Locked } from './locked.js';
import { MessagesService } from './messages.service.js';

const mostWaiting = 100;
const furthest = 366 * 86_400_000;

export interface Written {
  keyRound: number;
  body: Locked;
  sendAt: Date;
}

const show = ({ bodyLocked, createdAt: _, ...row }: ScheduledMessage) => ({
  ...row,
  body: JSON.parse(bodyLocked) as Locked,
});

/**
 * Messages that wait for their time. The device locks them when they are written, so it may be off when they leave.
 * A lock fits only the devices of that moment. When those change, one of the sender's devices locks the message
 * again; if none did in time, it is not sent, and the sender is told.
 */
@Injectable()
export class LaterService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  /** Hear when a message could not leave at its time. */
  readonly onFailed: ((row: ScheduledMessage) => Promise<unknown>)[] = [];
  private readonly logger = new Logger('Later');
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly chats: ChatsService,
    private readonly messages: MessagesService,
    private readonly live: LiveService,
    private readonly limits: Limits,
    private readonly account: AccountService,
  ) {}

  onApplicationBootstrap(): void {
    this.account.onDelete.push((tx, senderId) => tx.scheduledMessage.deleteMany({ where: { senderId } }));
    if (this.config.runJobs) this.timer = setInterval(() => void this.round(), 3000);
  }

  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  async list(me: Actor) {
    const rows = await this.database.scheduledMessage.findMany({
      where: { senderId: me.id },
      orderBy: [{ sendAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(show);
  }

  async add(me: Actor, chatId: number, { clientId, ...input }: Written & { clientId: string }) {
    await this.limits.use('message', me.id);
    const row = await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, chatId, me.id);
      await this.messages.mayWrite(tx, place, me.id);
      this.messages.mustKnowRound(place, input.keyRound);
      const key = { chatId_clientId: { chatId, clientId } };
      // Asked again, because the first answer got lost
      const known = await tx.scheduledMessage.findUnique({ where: key });
      if (known?.senderId === me.id) return known;
      if (known || (await tx.message.findUnique({ where: key }))) throw new Problem('already_exists', 409);
      if ((await tx.scheduledMessage.count({ where: { senderId: me.id } })) >= mostWaiting) {
        throw new Problem('too_many_later', 409);
      }
      return tx.scheduledMessage.create({ data: { chatId, clientId, senderId: me.id, ...this.stored(me, input) } });
    });
    this.tell(me.id, me.deviceId);
    return show(row);
  }

  /** Other words, another time, or the same message locked again. A time that is over means now. */
  async change(me: Actor, id: number, { instead, ...input }: Written & { instead?: string }) {
    const row = await this.mine(me, id, async (tx, place) => {
      await this.messages.mayWrite(tx, place, me.id);
      this.messages.mustKnowRound(place, input.keyRound);
      // Another device of mine changed the words or the time just now. What is only locked again must not undo that.
      if (instead) {
        const { bodyLocked } = await tx.scheduledMessage.findUniqueOrThrow({ where: { id } });
        if ((JSON.parse(bodyLocked) as Locked).ciphertext !== instead) throw new Problem('changed_meanwhile', 409);
      }
      return tx.scheduledMessage.update({ where: { id }, data: { ...this.stored(me, input), failedReason: null } });
    });
    this.tell(me.id, me.deviceId);
    if (row.sendAt <= new Date()) void this.round();
    return show(row);
  }

  /** Under the chat's lock, like the sending: it is taken back in time, or it was sent. Never both. */
  async cancel(me: Actor, id: number): Promise<void> {
    await this.mine(me, id, (tx) => tx.scheduledMessage.delete({ where: { id } }));
    this.tell(me.id, me.deviceId);
  }

  /** Sends what is due. Several servers may do this at once: the lock of the chat lets each message leave once. */
  round(): Promise<void> {
    this.running ??= this.sendDue()
      .catch((error) => this.logger.error(error))
      .finally(() => (this.running = undefined));
    return this.running;
  }

  private async sendDue(): Promise<void> {
    const due = await this.database.scheduledMessage.findMany({
      where: { sendAt: { lte: new Date() }, failedReason: null },
      orderBy: [{ sendAt: 'asc' }, { id: 'asc' }],
      take: 500,
    });
    for (const { id, chatId, senderId } of due) {
      try {
        await this.sendOne(id, chatId, senderId);
      } catch (error) {
        if (error instanceof Problem) await this.fail(id, error.code);
        else this.logger.error(error); // It stays, and the next round tries again.
      }
    }
  }

  private async sendOne(id: number, chatId: number, senderId: number): Promise<void> {
    const message = await this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, chatId, senderId);
      const row = await tx.scheduledMessage.findUnique({
        where: { id, failedReason: null, sendAt: { lte: new Date() } },
        include: { sender: { select: { user: { select: { suspendedAt: true } } } } },
      });
      if (!row) return undefined; // Sent by another server, taken back, or moved to another time
      if (row.sender.user.suspendedAt) throw new Problem('suspended', 403);
      await this.messages.mayWrite(tx, place, senderId);
      this.messages.mustKnowRound(place, row.keyRound);
      const { clientId, deviceId, bodyLocked } = row;
      await tx.scheduledMessage.delete({ where: { id } });
      return this.messages.write(tx, place, { senderId, deviceId, clientId, kind: 'MESSAGE', bodyLocked }, false);
    });
    if (!message) return;
    await this.messages.tell(message);
    this.tell(senderId);
  }

  private async fail(id: number, failedReason: string): Promise<void> {
    const [row] = await this.database.scheduledMessage.updateManyAndReturn({
      where: { id, failedReason: null },
      data: { failedReason },
    });
    if (!row) return;
    this.tell(row.senderId);
    await Promise.allSettled(this.onFailed.map((hear) => hear(row)));
  }

  private async mine<T>(
    me: Actor,
    id: number,
    work: (...given: Parameters<MessagesService['mayWrite']>) => Promise<T>,
  ): Promise<T> {
    const known = await this.database.scheduledMessage.findUnique({ where: { id }, select: { chatId: true } });
    if (!known) throw notFound();
    return this.database.write(async (tx) => {
      const place = await this.chats.lock(tx, known.chatId, me.id);
      if (!(await tx.scheduledMessage.findUnique({ where: { id, senderId: me.id } }))) throw notFound();
      return work(tx, place, me.id);
    });
  }

  private stored(me: Actor, { keyRound, body, sendAt }: Written) {
    if (sendAt.getTime() > Date.now() + furthest) throw new Problem('check_fields', 422, { sendAt: 'too_big' });
    return { deviceId: me.deviceId, keyRound, bodyLocked: JSON.stringify(body), sendAt };
  }

  private tell(userId: number, exceptDevice?: number): void {
    this.live.toUsers([userId], 'later', {}, exceptDevice);
  }
}
