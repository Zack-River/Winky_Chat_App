import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { createECDH, hkdfSync } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { generateRequestDetails } from 'web-push';
import type { Actor } from '../auth/actor.js';
import { CallsService } from '../calls/calls.service.js';
import { LaterService } from '../chats/later.service.js';
import { MessagesService } from '../chats/messages.service.js';
import { PromisesService } from '../chats/promises.service.js';
import { Problem } from '../common/problem.js';
import { AppConfig } from '../config.js';
import { DatabaseService } from '../database/database.service.js';
import type { Message, Pledge, ScheduledMessage } from '../generated/prisma/client.js';

/** The push services of the browsers. The server must never be talked into calling any other address. */
const services =
  /^(fcm\.googleapis\.com|[\w.-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;

/** What a notification needs. It never holds words from a message: the server does not know them. */
export interface Note {
  type: 'message' | 'request' | 'call' | 'missed' | 'not_sent' | 'promise';
  chatId: number;
  callId?: string;
  kind?: Message['kind'];
  /** The group's name, or nothing in a chat of two. */
  group: string | null;
  from: string;
  /** How many messages of this chat are not read yet. */
  count: number;
  language: string;
}

interface Sending {
  seconds: number;
  isUrgent?: boolean;
}

/**
 * Notifications for devices where Winky is closed. The browser's maker carries them, locked for that browser.
 * They are a courtesy: a lost one loses no message, so they are never stored.
 */
@Injectable()
export class PushService implements OnModuleInit, OnApplicationShutdown {
  /** Whoever has the chat open reads the message in this time, and needs no notification. */
  patience = 1500;
  /** How long to wait before each new try, when the push service is away. */
  pauses = [2000, 15_000];
  readonly publicKey: string;
  private readonly logger = new Logger('Push');
  private readonly privateKey: string;
  private isClosed = false;

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly messages: MessagesService,
    private readonly calls: CallsService,
    private readonly later: LaterService,
    private readonly promises: PromisesService,
  ) {
    // Made from the server's one secret, so there is no second one to keep.
    const secret = Buffer.from(hkdfSync('sha256', config.key, '', 'winky web push', 32));
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(secret);
    this.privateKey = secret.toString('base64url');
    this.publicKey = pair.getPublicKey().toString('base64url');
  }

  onModuleInit(): void {
    const quietly = (work: Promise<unknown>) =>
      void work.catch((error) => this.isClosed || this.logger.error(error instanceof Error ? error.message : error));
    this.messages.onTold.push((message) => quietly(this.onMessage(message)));
    this.calls.onRinging.push((call) => quietly(this.onRinging(call)));
    this.later.onFailed.push(async (row) => quietly(this.onNotSent(row)));
    this.promises.onDue.push(async (row) => quietly(this.onDue(row)));
  }

  onApplicationShutdown(): void {
    this.isClosed = true;
  }

  async state(me: Actor) {
    const isOn = (await this.database.pushSubscription.count({ where: { deviceId: me.deviceId } })) > 0;
    return { publicKey: this.publicKey, isOn };
  }

  async turnOn(me: Actor, { endpoint, keys }: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    const { protocol, hostname, host, username } = new URL(endpoint);
    const isKnown = protocol === 'https:' && host === hostname && !username && services.test(hostname);
    if (!isKnown && !this.config.pushHosts.includes(host)) throw new Problem('push_unknown', 422);
    await this.database.write(async (tx) => {
      // One browser has one address. If somebody else used it before, it is theirs no more.
      await tx.pushSubscription.deleteMany({ where: { OR: [{ endpoint }, { deviceId: me.deviceId }] } });
      await tx.pushSubscription.create({ data: { deviceId: me.deviceId, endpoint, keys } });
    });
  }

  async turnOff(me: Actor): Promise<void> {
    await this.database.pushSubscription.deleteMany({ where: { deviceId: me.deviceId } });
  }

  // ---- What is worth a notification

  private async onMessage(message: Message): Promise<void> {
    // An edit, a reaction or a promise is no new message.
    if (message.kind === 'SYSTEM' || message.version > 1) return;
    await pause(this.patience, undefined, { ref: false });
    if (this.isClosed) return;
    const { chatId, number, kind } = message;
    const members = await this.members(chatId, message.senderId, {
      readTo: { lt: number },
      fromNumber: { lt: number },
    });
    await this.each(members, message.senderId, { seconds: 7 * 86_400 }, (one) => ({
      type: kind === 'CALL' ? 'missed' : one.state === 'REQUESTED' ? 'request' : 'message',
      kind,
      count: number - Math.max(one.readTo, one.fromNumber, one.clearedTo),
    }));
  }

  private async onRinging(call: { id: string; chatId: number; startedById: number | null }): Promise<void> {
    const members = await this.members(call.chatId, call.startedById, { state: 'ACTIVE' });
    // It is of no use after the ringing.
    await this.each(members, call.startedById, { seconds: 40, isUrgent: true }, () => ({
      type: 'call',
      callId: call.id,
      count: 1,
    }));
  }

  private async onNotSent({ chatId, senderId }: ScheduledMessage): Promise<void> {
    const mine = await this.members(chatId, null, { userId: senderId });
    const other = await this.database.member.findFirst({ where: { chatId, userId: { not: senderId } } });
    await this.each(mine, other?.userId ?? senderId, { seconds: 86_400 }, () => ({ type: 'not_sent', count: 1 }));
  }

  /** Told to whoever promised, in a muted chat too: this one is from them, not from the others. */
  private async onDue({ chatId, ownerId }: Pledge): Promise<void> {
    const mine = await this.members(chatId, null, { userId: ownerId, state: 'ACTIVE' }, true);
    const other = await this.database.member.findFirst({ where: { chatId, userId: { not: ownerId } } });
    await this.each(mine, other?.userId ?? ownerId, { seconds: 86_400 }, () => ({ type: 'promise', count: 1 }));
  }

  /** Those who can be told, with their devices. Muted chats stay silent. */
  private members(chatId: number, exceptId: number | null, where: object, evenMuted = false) {
    return this.database.member.findMany({
      where: {
        AND: [
          { chatId, userId: { not: exceptId ?? 0 } },
          // Most people have none turned on, and then this is the only question asked.
          { user: { suspendedAt: null, devices: { some: { signedOutAt: null, pushSubscriptions: { isNot: null } } } } },
          { OR: [{ state: 'ACTIVE' }, { state: 'REQUESTED', chat: { kind: { not: 'GROUP' } } }] },
          evenMuted ? {} : { OR: [{ mutedUntil: null }, { mutedUntil: { lt: new Date() } }] },
          where,
        ],
      },
      include: {
        chat: { select: { kind: true, title: true } },
        user: {
          select: {
            language: true,
            devices: {
              where: { signedOutAt: null, pushSubscriptions: { isNot: null } },
              select: { pushSubscriptions: true },
            },
          },
        },
      },
    });
  }

  private async each(
    members: Awaited<ReturnType<PushService['members']>>,
    fromId: number | null,
    how: Sending,
    more: (member: (typeof members)[number]) => Omit<Note, 'chatId' | 'group' | 'from' | 'language'>,
  ): Promise<void> {
    const reached = members.filter(({ user }) => user.devices.length);
    if (!reached.length) return;
    const from = await this.database.user.findUnique({ where: { id: fromId ?? 0 }, select: { displayName: true } });
    const contacts = await this.database.contact.findMany({
      where: { contactId: fromId ?? 0, userId: { in: reached.map(({ userId }) => userId) } },
    });
    const all = reached.flatMap((member) => {
      const note: Note = {
        chatId: member.chatId,
        group: member.chat.kind === 'GROUP' ? member.chat.title : null,
        // As this person calls them
        from: contacts.find(({ userId }) => userId === member.userId)?.ownName || (from?.displayName ?? ''),
        language: member.user.language,
        ...more(member),
      };
      return member.user.devices.map(({ pushSubscriptions: push }) => ({ push: push!, note }));
    });
    for (let at = 0; at < all.length; at += 20) {
      await Promise.all(all.slice(at, at + 20).map(({ push, note }) => this.send(push, note, how)));
    }
  }

  private async send(
    { deviceId, endpoint, keys }: { deviceId: number; endpoint: string; keys: unknown },
    note: Note,
    { seconds, isUrgent }: Sending,
  ): Promise<void> {
    const { publicKey, privateKey } = this;
    const { origin, protocol } = this.config.publicUrl;
    const request = generateRequestDetails(
      { endpoint, keys: keys as { p256dh: string; auth: string } },
      JSON.stringify(note),
      {
        vapidDetails: { subject: protocol === 'https:' ? origin : 'mailto:winky@localhost', publicKey, privateKey },
        TTL: seconds,
        urgency: isUrgent ? 'high' : 'normal',
        // A device that was off gets only the newest one of each chat.
        topic: `${note.type === 'call' || note.type === 'promise' ? note.type : 'chat'}-${note.chatId}`,
      },
    );
    for (const wait of [...this.pauses, undefined]) {
      const answer = await fetch(endpoint, {
        method: 'POST',
        headers: request.headers as Record<string, string>,
        body: new Uint8Array(request.body ?? []),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
      await answer?.body?.cancel();
      if (answer?.ok || this.isClosed) return;
      if (answer?.status === 404 || answer?.status === 410) {
        // This browser wants no more of them.
        await this.database.pushSubscription.deleteMany({ where: { deviceId, endpoint } });
        return;
      }
      const isPassing = !answer || answer.status === 429 || answer.status >= 500;
      if (!isPassing || wait === undefined || wait > seconds * 500) {
        return this.logger.warn(`A notification was not taken: ${answer?.status ?? 'no answer'}`);
      }
      await pause(wait, undefined, { ref: false });
    }
  }
}
