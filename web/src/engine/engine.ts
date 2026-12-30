import type { Socket } from 'socket.io-client';
import { type Api, Refusal } from './api.ts';
import { type Approval, Crypto, type Standing } from './crypto.ts';
import { type Held, Store } from './store.ts';
import type { Account, Chat, Contact, Content, Envelope, Message, Outgoing } from './types.ts';
import { wordsOf } from './words.ts';

const pageSize = 50;
const messageType = 'winky.message';

export interface Presence {
  userId: number;
  isOnline: boolean;
  lastSeenAt: string | null;
}

export interface News {
  chats: undefined;
  messages: { chatId: number };
  outbox: undefined;
  account: undefined;
  contacts: undefined;
  connection: undefined;
  standing: undefined;
  approval: Approval;
  typing: { chatId: number; userId: number };
  presence: Presence;
  arrived: Message;
  signedOut: undefined;
}

export interface Parts {
  api: Api;
  connect: () => Socket;
  /** Kept apart for each device, so two people can use one browser. */
  storeName: (account: Account) => string;
  /** Where the library keeps its keys. Without it they live in memory only. */
  keepKeys?: boolean;
}

const mix = (n: number) => new Promise((resolve) => setTimeout(resolve, n * (0.5 + Math.random())));

/**
 * The app without its screens. Screens read from this device's own copy and never wait for the network.
 * What a person writes goes into an outbox first. Then three things run by themselves: the outbox empties
 * in order, news arrives over the connection, and after every reconnection the device asks for what it missed.
 */
export class Engine {
  readonly chats = new Map<number, Chat>();
  readonly held = new Map<number, Held>();
  outbox: Outgoing[] = [];
  contacts: Contact[] = [];
  standing: Standing = 'ready';
  isConnected = false;
  isSynced = false;
  private socket?: Socket;
  private isClosed = false;
  private readonly hearers = new Map<string, Set<(data: any) => void>>();
  private syncing?: Promise<void>;
  private again = false;
  private failures = 0;
  private sending?: Promise<void>;
  private retry?: ReturnType<typeof setTimeout>;

  private constructor(
    readonly api: Api,
    readonly store: Store,
    readonly crypto: Crypto,
    public account: Account,
    private readonly parts: Parts,
  ) {}

  /** Opens with this device's own copy. The network is only needed the first time. */
  static async open(parts: Parts, known?: Account): Promise<Engine> {
    const account = await parts.api.get<Account>('/me').catch((error: Refusal) => {
      if (known && error.isPassing) return known;
      throw error;
    });
    const name = parts.storeName(account);
    const store = await Store.open(name);
    const crypto = await Crypto.open(
      parts.api,
      { id: account.id, deviceId: account.deviceId },
      parts.keepKeys ? `${name}-keys` : undefined,
    );
    const engine = new Engine(parts.api, store, crypto, account, parts);
    for (const chat of await store.chats()) engine.chats.set(chat.id, chat);
    for (const held of await store.allHeld()) engine.held.set(held.chatId, held);
    engine.outbox = await store.outbox();
    engine.contacts = (await store.note<Contact[]>('contacts')) ?? [];
    engine.standing = (await store.note<Standing>('standing')) ?? 'needs_approval';
    crypto.onKeys = (ids) => void engine.openWaiting(ids).catch(() => undefined);
    crypto.onApproval = (approval) => engine.tell('approval', approval);
    crypto.onReady = () => void engine.setStanding('ready');
    return engine;
  }

  on<K extends keyof News>(event: K, hearer: (data: News[K]) => void): () => void {
    const hearers = this.hearers.get(event) ?? new Set();
    this.hearers.set(event, hearers.add(hearer));
    return () => void hearers.delete(hearer);
  }

  private tell<K extends keyof News>(event: K, ...[data]: News[K] extends undefined ? [] : [News[K]]): void {
    for (const hearer of this.hearers.get(event) ?? []) hearer(data);
  }

  start(): void {
    const socket = (this.socket = this.parts.connect());
    socket.on('ready', () => this.setConnected(true));
    socket.on('disconnect', (reason) => {
      this.setConnected(false);
      // The server closed it: signed out from another device, or it is restarting.
      if (reason === 'io server disconnect') void this.checkSignedIn();
    });
    socket.on('connect_error', (error) => error.message === 'sign_in_needed' && this.tell('signedOut'));
    socket.on('message', (envelope: Envelope) => void this.arrive(envelope));
    socket.on('marks', (marks) => void this.applyMarks(marks));
    socket.on('chat', ({ chatId }: { chatId: number }) => void this.refreshChat(chatId).catch(() => undefined));
    socket.on('keys', ({ userId }: { userId: number }) => {
      this.crypto.peopleChanged([userId]);
      if (userId === this.account.id) void this.checkStanding().catch(() => undefined);
    });
    socket.on('mail', () => void this.crypto.receive().catch(() => undefined));
    socket.on('typing', (data) => this.tell('typing', data));
    socket.on('presence', (data) => this.tell('presence', data));
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.retry);
    this.socket?.close();
    this.crypto.close();
    this.store.close();
  }

  private setConnected(isConnected: boolean): void {
    this.isConnected = isConnected;
    if (!isConnected) this.isSynced = false;
    this.tell('connection');
    if (isConnected) void this.sync();
  }

  private async checkSignedIn(): Promise<void> {
    try {
      await this.api.get('/me');
      if (!this.isClosed) this.socket?.connect();
    } catch (error) {
      if ((error as Refusal).status === 401) this.tell('signedOut');
      else setTimeout(() => !this.isClosed && this.socket?.connect(), 3000);
    }
  }

  // ---- Catching up

  /** Asks for everything missed. A second call while one runs makes it run once more. */
  sync(): Promise<void> {
    if (this.syncing) {
      this.again = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      do {
        this.again = false;
        await this.catchUp();
      } while (this.again && !this.isClosed);
      this.isSynced = true;
      this.failures = 0;
      this.tell('connection');
    })()
      .catch((error: Refusal) => {
        if (error.status === 401) this.tell('signedOut');
        else if (!this.isClosed && this.isConnected)
          this.retry = setTimeout(() => void this.sync(), Math.min(30_000, 500 * 2 ** this.failures++));
      })
      .finally(() => (this.syncing = undefined));
    return this.syncing.then(() => void this.empty());
  }

  private async catchUp(): Promise<void> {
    await this.setStanding(await this.crypto.start());
    const [account, contacts] = await Promise.all([this.api.get<Account>('/me'), this.api.get<Contact[]>('/contacts')]);
    this.account = account;
    this.tell('account');
    await this.setContacts(contacts);
    for (let more = true; more;) {
      const have = Object.fromEntries([...this.held.values()].map(({ chatId, to, change }) => [chatId, [to, change]]));
      const answer = await this.api.post<{
        chats: Chat[];
        messages: Envelope[];
        from: Record<string, number>;
        more: boolean;
      }>('/sync', { have });
      this.chats.clear();
      for (const chat of answer.chats) this.chats.set(chat.id, chat);
      await this.store.putChats(answer.chats);
      await this.crypto.know([
        ...new Set(answer.chats.flatMap(({ members }) => members.map(({ person }) => person.id))),
      ]);
      const byChat = Map.groupBy(answer.messages, ({ chatId }) => chatId);
      for (const [chatId, envelopes] of byChat)
        await this.inLine(() => this.takeIn(chatId, envelopes, answer.from[chatId]));
      this.tell('chats');
      more = answer.more;
    }
    await this.openWaiting([...this.chats.keys()]);
    for (const chat of this.chats.values()) await this.markDelivered(chat.id);
  }

  private line: Promise<unknown> = Promise.resolve();

  /** All that changes the stored messages waits here, so what is held and what is stored always agree. */
  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const next = this.line.then(work);
    this.line = next.catch(() => undefined);
    return next;
  }

  /** Stores a run of messages that follows what is held. `from` starts anew, after a long absence. Runs in line. */
  private async takeIn(chatId: number, run: Envelope[], from?: number): Promise<void> {
    const known = this.held.get(chatId);
    const isNew = from !== undefined && from > (known?.to ?? 0) + 1;
    // Some may have come over the connection while the question was on its way.
    const envelopes = isNew ? run : run.filter(({ number }) => number > (known?.to ?? 0));
    if (!envelopes.length) return;
    const held: Held = {
      chatId,
      from: isNew ? from : (known?.from ?? envelopes[0].number),
      to: envelopes.at(-1)!.number,
      change: known?.change ?? this.chats.get(chatId)?.lastChange ?? 0,
    };
    const messages = await Promise.all(envelopes.map((envelope) => this.unlock(envelope)));
    const mine = messages.filter(({ senderId }) => senderId === this.account.id).map(({ clientId }) => clientId);
    await this.store.putMessages(messages, held, mine);
    this.held.set(chatId, held);
    if (mine.length) await this.readOutbox();
    this.tell('messages', { chatId });
  }

  /** One page that ends before a number, oldest first. It comes from the server when it is not here. */
  async page(chatId: number, before = Infinity): Promise<Message[]> {
    const read = () => this.store.page(chatId, before, pageSize, this.held.get(chatId)?.from ?? 0);
    const page = await read();
    const held = this.held.get(chatId);
    const chat = this.chats.get(chatId);
    const first = Math.max(chat?.mine.fromNumber ?? 0, chat?.mine.clearedTo ?? 0) + 1;
    if (page.length === pageSize || !held || held.from <= first || !this.isConnected) return page;
    await this.inLine(async () => {
      const envelopes = await this.api.get<Envelope[]>(
        `/chats/${chatId}/messages?before=${held.from}&size=${pageSize}`,
      );
      const messages = await Promise.all(envelopes.map((envelope) => this.unlock(envelope)));
      const next = { ...this.held.get(chatId)!, from: envelopes.length < pageSize ? first : envelopes[0].number };
      await this.store.putMessages(messages, next);
      this.held.set(chatId, next);
    });
    return read();
  }

  private async arrive(envelope: Envelope): Promise<void> {
    const { chatId, number } = envelope;
    const isTaken = await this.inLine(async () => {
      const to = this.held.get(chatId)?.to ?? 0;
      const chat = this.chats.get(chatId);
      if (number <= to) return true;
      // Something before it is missing, or the chat is new here.
      if (!chat || number !== to + 1) return false;
      await this.takeIn(chatId, [envelope]);
      const now = this.chats.get(chatId)!;
      await this.keepChat({ ...now, lastNumber: Math.max(now.lastNumber, number), lastMessageAt: envelope.sentAt });
      const message = await this.store.message(chatId, number);
      if (message && message.senderId !== this.account.id) this.tell('arrived', message);
      return true;
    }).catch(() => false);
    if (isTaken) await this.markDelivered(chatId);
    else await this.sync();
  }

  /** Reads what a message says, and refuses it when it was moved, copied or changed on the way. */
  private async unlock(envelope: Envelope): Promise<Message> {
    const closed: Message = { ...envelope, content: null, reading: 'open', isSure: true, words: [] };
    if (!envelope.body) return closed;
    const opened = await this.crypto.open(envelope, envelope.body, messageType);
    if (opened.state !== 'open') return { ...closed, reading: opened.state };
    const { clientId, replyTo, kind, content } = opened.content;
    if (clientId !== envelope.clientId || replyTo !== envelope.replyTo || kind !== envelope.kind)
      return { ...closed, reading: 'broken' };
    return { ...closed, content, isSure: opened.isSure, words: wordsOf(content.text) };
  }

  /** Keys came: messages that waited for them can be read now. */
  private openWaiting(chatIds: number[]): Promise<void> {
    return this.inLine(async () => {
      for (const chatId of chatIds) {
        const waiting = await this.store.waiting(chatId);
        const tried = await Promise.all(waiting.map((message) => this.unlock(message)));
        const opened = tried.filter(({ reading }) => reading !== 'waiting');
        if (!opened.length) continue;
        await this.store.putMessages(opened);
        this.tell('messages', { chatId });
        this.tell('chats');
      }
    });
  }

  // ---- Chats

  async refreshChat(chatId: number): Promise<Chat | undefined> {
    try {
      const chat = await this.api.get<Chat>(`/chats/${chatId}`);
      await this.keepChat(chat);
      if (chat.lastNumber > (this.held.get(chatId)?.to ?? 0) || chat.lastChange > (this.held.get(chatId)?.change ?? 0))
        void this.sync();
      return chat;
    } catch (error) {
      if ((error as Refusal).status !== 404) throw error;
      this.chats.delete(chatId);
      this.tell('chats');
      return undefined;
    }
  }

  async keepChat(chat: Chat): Promise<Chat> {
    this.chats.set(chat.id, chat);
    await this.store.putChat(chat);
    this.tell('chats');
    return chat;
  }

  async openDirect(userId: number): Promise<Chat> {
    const known = [...this.chats.values()].find(
      ({ kind, mine, members }) =>
        mine.state === 'ACTIVE' &&
        (userId === this.account.id
          ? kind === 'SELF'
          : kind === 'DIRECT' && members.some(({ person }) => person.id === userId)),
    );
    return known ?? this.keepChat(await this.api.post<Chat>('/chats/direct', { userId }));
  }

  accept = async (chatId: number) => {
    await this.keepChat(await this.api.post<Chat>(`/chats/${chatId}/accept`));
    await this.setContacts(await this.api.get<Contact[]>('/contacts'));
  };
  refuse = async (chatId: number) => {
    await this.api.post(`/chats/${chatId}/refuse`);
    await this.refreshChat(chatId);
  };

  async arrange(
    chatId: number,
    change: { mutedUntil?: string | null; isPinned?: boolean; isArchived?: boolean; clear?: boolean },
  ): Promise<void> {
    const chat = await this.api.patch<Chat>(`/chats/${chatId}/mine`, change);
    if (change.clear) await this.store.clear(chatId, chat.mine.clearedTo);
    await this.keepChat(chat);
    this.tell('messages', { chatId });
  }

  async setContacts(contacts: Contact[]): Promise<void> {
    this.contacts = contacts;
    await this.store.putNote('contacts', contacts);
    this.tell('contacts');
  }

  // ---- Delivered and read

  private async applyMarks(marks: {
    chatId: number;
    userId: number;
    deliveredTo: number;
    readTo?: number;
  }): Promise<void> {
    const chat = this.chats.get(marks.chatId);
    if (!chat) return;
    const { deliveredTo, readTo } = marks;
    const mine =
      marks.userId === this.account.id ? { ...chat.mine, deliveredTo, readTo: readTo ?? chat.mine.readTo } : chat.mine;
    const members = chat.members.map((one) =>
      one.person.id === marks.userId ? { ...one, deliveredTo, readTo: readTo ?? one.readTo } : one,
    );
    await this.keepChat({ ...chat, mine, members });
    this.tell('messages', { chatId: chat.id });
  }

  private async mark(chatId: number, marks: { delivered?: number; read?: number }): Promise<void> {
    await this.api.post(`/chats/${chatId}/marks`, marks).catch(() => undefined);
  }

  private async markDelivered(chatId: number): Promise<void> {
    const chat = this.chats.get(chatId);
    const to = this.held.get(chatId)?.to ?? 0;
    const read = (await this.store.note<number>(`read:${chatId}`)) ?? 0;
    if (!chat || (to <= chat.mine.deliveredTo && read <= chat.mine.readTo)) return;
    await this.applyMarks({
      chatId,
      userId: this.account.id,
      deliveredTo: Math.max(to, chat.mine.deliveredTo),
      readTo: Math.max(read, chat.mine.readTo),
    });
    await this.mark(chatId, { delivered: to || undefined, read: read || undefined });
  }

  /** Read on this device. Without a connection it is remembered, and told later. */
  async markRead(chatId: number): Promise<void> {
    const chat = this.chats.get(chatId);
    const to = this.held.get(chatId)?.to ?? 0;
    if (!chat || to <= chat.mine.readTo) return;
    await this.store.putNote(`read:${chatId}`, to);
    if (this.isConnected) await this.markDelivered(chatId);
    else await this.applyMarks({ chatId, userId: this.account.id, deliveredTo: to, readTo: to });
  }

  unread = ({ lastNumber, mine }: Chat) =>
    Math.max(0, lastNumber - Math.max(mine.readTo, mine.fromNumber, mine.clearedTo));

  // ---- Sending

  /** Kept on this device first, so it is never lost. It leaves as soon as it can, in the order written. */
  async send(
    chatId: number,
    content: Content | null,
    { replyTo = null, kind = 'MESSAGE' as Outgoing['kind'] }: { replyTo?: number | null; kind?: Outgoing['kind'] } = {},
  ): Promise<void> {
    await this.store.addOutgoing({
      chatId,
      clientId: crypto.randomUUID(),
      kind,
      content,
      replyTo,
      createdAt: new Date().toISOString(),
    });
    await this.readOutbox();
    void this.empty();
  }

  private async readOutbox(): Promise<void> {
    this.outbox = await this.store.outbox();
    this.tell('outbox');
  }

  tryAgain = async (row: Outgoing) => {
    await this.store.putOutgoing({ ...row, refused: undefined });
    await this.readOutbox();
    void this.empty();
  };
  dropOutgoing = async (id: number) => {
    await this.store.dropOutgoing(id);
    await this.readOutbox();
  };

  /** Sends what waits, one after the other. */
  empty(): Promise<void> {
    this.sending ??= this.work().finally(() => (this.sending = undefined));
    return this.sending;
  }

  private async work(): Promise<void> {
    clearTimeout(this.retry);
    for (let tries = 0; !this.isClosed && this.isConnected && this.standing === 'ready';) {
      const next = (await this.store.outbox()).find(({ refused }) => !refused);
      if (!next) return;
      try {
        await this.sendOne(next);
        tries = 0;
      } catch (error) {
        const refusal = error instanceof Refusal ? error : new Refusal('cannot_lock', 422);
        if (refusal.status === 401) return this.tell('signedOut');
        if (refusal.isPassing) {
          if (!this.isConnected) return;
          await mix(Math.min(30_000, 500 * 2 ** tries++));
          continue;
        }
        await this.store.putOutgoing({ ...next, refused: refusal.code });
        await this.readOutbox();
      }
    }
  }

  private async sendOne(row: Outgoing): Promise<void> {
    const { chatId, clientId, kind, content, replyTo } = row;
    for (let round = 0; ; round++) {
      const chat = this.chats.get(chatId);
      if (!chat) throw new Refusal('not_found', 404);
      const body = content && (await this.lockFor(chat, messageType, { clientId, kind, replyTo, content }));
      try {
        const envelope = await this.api.post<Envelope>(`/chats/${chatId}/messages`, {
          clientId,
          kind,
          keyRound: chat.keyRound,
          body,
          replyTo,
        });
        return await this.inLine(() => this.sent(envelope, content));
      } catch (error) {
        // Somebody's devices changed since. Look again and lock it for the devices there are now.
        if ((error as Refusal).code !== 'keys_changed' || round === 5) throw error;
        await this.keysChanged(chatId);
      }
    }
  }

  async keysChanged(chatId: number): Promise<void> {
    const chat = await this.keepChat(await this.api.get<Chat>(`/chats/${chatId}`));
    this.crypto.peopleChanged(chat.members.map(({ person }) => person.id));
  }

  /** Locks something for a chat, unless somebody in it became someone else. */
  async lockFor(chat: Chat, type: string, content: object) {
    const ids = chat.members
      .filter(
        ({ state, person }) =>
          (state === 'ACTIVE' || (state === 'REQUESTED' && chat.kind === 'DIRECT')) && !person.isDeleted,
      )
      .map(({ person }) => person.id);
    const body = await this.crypto.lock(chat.id, ids, type, content);
    if ((await this.crypto.replaced(ids)).length) throw new Refusal('identity_replaced', 409);
    return body;
  }

  private async sent(envelope: Envelope, content: Content | null): Promise<void> {
    const { chatId, number, clientId } = envelope;
    const message: Message = { ...envelope, content, reading: 'open', isSure: true, words: wordsOf(content?.text) };
    const held = this.held.get(chatId);
    const to = held?.to ?? 0;
    const isNext = number === to + 1;
    const next = isNext
      ? { chatId, from: 1, change: this.chats.get(chatId)?.lastChange ?? 0, ...held, to: number }
      : undefined;
    // With a hole before it, the message is shown now and the hole is filled by asking.
    await this.store.putMessages([message], next, [clientId]);
    if (next) this.held.set(chatId, next);
    await this.readOutbox();
    const chat = this.chats.get(chatId);
    if (chat) {
      const lastNumber = Math.max(chat.lastNumber, number);
      const mine = { ...chat.mine, deliveredTo: lastNumber, readTo: Math.max(chat.mine.readTo, isNext ? number : 0) };
      await this.keepChat({ ...chat, lastNumber, lastMessageAt: envelope.sentAt, mine });
    }
    this.tell('messages', { chatId });
    if (number > to + 1) void this.sync();
  }

  // ---- This device

  private async setStanding(standing: Standing): Promise<void> {
    const wasWaiting = this.standing !== 'ready';
    this.standing = standing;
    await this.store.putNote('standing', standing);
    this.tell('standing');
    if (wasWaiting && standing === 'ready') void this.empty();
  }

  private async checkStanding(): Promise<void> {
    await this.crypto.receive();
    await this.setStanding(await this.crypto.standing());
  }

  // ---- Small news

  typing = (chatId: number) => this.socket?.volatile.emit('typing', { chatId });
  watch = (userId: number): Promise<Presence | null> =>
    this.socket?.connected
      ? this.socket
          .timeout(5000)
          .emitWithAck('watch', { userId })
          .catch(() => null)
      : Promise.resolve(null);
  unwatch = (userId: number) => this.socket?.emit('unwatch', { userId });
}
