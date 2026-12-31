import type { Socket } from 'socket.io-client';
import { type Api, Refusal } from './api.ts';
import { Calls } from './calls.ts';
import { type Approval, Crypto, type Standing } from './crypto.ts';
import { type Held, Store } from './store.ts';
import type {
  Account,
  Attached,
  Chat,
  Contact,
  Content,
  Envelope,
  FileRef,
  Later,
  Locked,
  Message,
  Outgoing,
  Reading,
  Role,
  Settings,
} from './types.ts';
import { wordsOf } from './words.ts';

const pageSize = 50;
const messageType = 'winky.message';
const reactionType = 'winky.reaction';

export interface Presence {
  userId: number;
  isOnline: boolean;
  lastSeenAt: string | null;
}

export interface News {
  chats: undefined;
  messages: { chatId: number };
  outbox: undefined;
  later: undefined;
  promises: undefined;
  account: undefined;
  contacts: undefined;
  connection: undefined;
  standing: undefined;
  approval: Approval;
  typing: { chatId: number; userId: number };
  presence: Presence;
  arrived: Message;
  calls: undefined;
  /** Keys came for these chats. */
  keys: number[];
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
  /** "chat:number" of the messages I starred. */
  stars = new Set<string>();
  outbox: Outgoing[] = [];
  /** Messages that the server sends at their time. */
  later: Later[] = [];
  /** The messages with an open promise in my chats, also those too old to be on this device. */
  promises: Message[] = [];
  readonly calls = new Calls(this, () => this.tell('calls'));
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
  private sweep?: ReturnType<typeof setInterval>;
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
    engine.later = (await store.note<Later[]>('later')) ?? [];
    engine.promises = (await store.note<Message[]>('promises')) ?? [];
    engine.contacts = (await store.note<Contact[]>('contacts')) ?? [];
    engine.stars = new Set(await store.note<string[]>('stars'));
    engine.standing = (await store.note<Standing>('standing')) ?? 'needs_approval';
    crypto.onKeys = (ids) => {
      engine.tell('keys', ids);
      void engine.openWaiting(ids).catch(() => undefined);
      void engine.openLater().catch(() => undefined);
    };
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
    this.sweep = setInterval(() => void this.expire(), 20_000);
    void this.expire();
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
    socket.on('call', () => void this.calls.look());
    socket.on('later', () => void this.readLater().catch(() => undefined));
    socket.on('keys', ({ userId }: { userId: number }) => {
      this.crypto.peopleChanged([userId]);
      if (this.calls.running.size) void this.calls.look();
      void this.lockAgain(userId).catch(() => undefined);
      if (userId === this.account.id) void this.checkStanding().catch(() => undefined);
    });
    socket.on('mail', () => void this.takeMail());
    socket.on('star', ({ chatId, number, isOn }) => void this.keepStar(`${chatId}:${number}`, isOn));
    socket.on('typing', (data) => this.tell('typing', data));
    socket.on('presence', (data) => this.tell('presence', data));
  }

  close(): void {
    // Signing out is told twice: by the answer, and by the server that ends the connection.
    if (this.isClosed) return;
    this.isClosed = true;
    clearTimeout(this.retry);
    clearInterval(this.sweep);
    this.calls.close();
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
    // It rings before old messages are read.
    void this.calls.look();
    for (let more = true; more;) {
      const have = Object.fromEntries([...this.held.values()].map(({ chatId, to, change }) => [chatId, [to, change]]));
      const answer = await this.api.post<{
        chats: Chat[];
        messages: Envelope[];
        changed: Envelope[];
        stars: [number, number][];
        from: Record<string, number>;
        more: boolean;
      }>('/sync', { have });
      this.chats.clear();
      const chats = answer.chats.map((chat: Chat) => this.notOlder(chat));
      for (const chat of chats) this.chats.set(chat.id, chat);
      await this.store.putChats(chats);
      await this.crypto.know([
        ...new Set(answer.chats.flatMap(({ members }) => members.map(({ person }) => person.id))),
      ]);
      const byChat = Map.groupBy(answer.messages, ({ chatId }) => chatId);
      for (const [chatId, envelopes] of byChat)
        await this.inLine(() => this.takeIn(chatId, envelopes, answer.from[chatId]));
      const changed = Map.groupBy(answer.changed, ({ chatId }) => chatId);
      for (const chat of answer.chats) await this.inLine(() => this.takeChanges(chat, changed.get(chat.id) ?? []));
      this.stars = new Set(answer.stars.map(([chatId, number]) => `${chatId}:${number}`));
      await this.store.putNote('stars', [...this.stars]);
      this.tell('chats');
      more = answer.more;
    }
    await this.openWaiting([...this.chats.keys()]);
    for (const chat of this.chats.values()) await this.markDelivered(chat.id);
    await this.readLater();
    await this.readPromises();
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

  /** Edits, reactions and the like in messages that this device already has. Runs in line. */
  private async takeChanges({ id, lastChange }: Chat, envelopes: Envelope[]): Promise<void> {
    const held = this.held.get(id);
    if (!held || held.change >= lastChange) return;
    const known = envelopes.filter(({ number }) => number >= held.from && number <= held.to);
    const next = { ...held, change: lastChange };
    await this.store.putMessages(await Promise.all(known.map((envelope) => this.unlock(envelope))), next);
    this.held.set(id, next);
    if (known.length) this.tell('messages', { chatId: id });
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
      if (number <= to) {
        await this.keepOne(envelope);
        return true;
      }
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
    const { clientId, chatId } = envelope;
    const reactions = await Promise.all(
      envelope.reactions.map(async ({ userId, emoji }) => {
        const opened = await this.crypto.open({ chatId, senderId: userId }, emoji, reactionType);
        if (opened.state === 'waiting') return { userId, emoji };
        // It names the message it belongs to, so it cannot be moved to another one.
        const isReal = opened.state === 'open' && opened.content.clientId === clientId;
        return isReal ? { userId, emoji, text: String(opened.content.emoji) } : undefined;
      }),
    );
    const base = { ...envelope, reactions: reactions.filter((one) => one !== undefined) };
    const show = (reading: Reading, more: Partial<Message> = {}, mayChange = reading === 'waiting'): Message => ({
      ...base,
      content: null,
      isSure: true,
      words: [],
      pins: envelope.isPinned ? 1 : 0,
      ...more,
      reading,
      waits: mayChange || base.reactions.some(({ text }) => !text) ? 1 : 0,
    });
    if (!envelope.body) return show('open');
    const opened = await this.crypto.open(envelope, envelope.body, messageType);
    if (opened.state === 'waiting') return show('waiting');
    if (opened.state === 'broken') return show('broken', {}, opened.mayChange);
    const { replyTo, kind, content } = opened.content;
    // The answered message may be gone from the server by now. A different one means somebody changed it.
    const isSame = replyTo === envelope.replyTo || envelope.replyTo === null || envelope.replyTo === undefined;
    if (opened.content.clientId !== clientId || kind !== envelope.kind || !isSame) return show('broken');
    const words = wordsOf(
      [content.text, content.poll?.question, ...(content.files ?? []).map((one: FileRef) => one.name)].join(' '),
    );
    return show('open', { content, isSure: opened.isSure, words, replyTo });
  }

  /** Keys came: messages that waited for them can be read now. */
  private openWaiting(chatIds: number[]): Promise<void> {
    return this.inLine(async () => {
      for (const chatId of chatIds) {
        const waiting = await this.store.waiting(chatId);
        const tried = await Promise.all(waiting.map((message) => this.unlock(message)));
        const better = tried.filter(
          (one, at) => one.reading !== waiting[at].reading || one.waits !== waiting[at].waits,
        );
        if (!better.length) continue;
        await this.store.putMessages(better);
        await this.notePromises(better);
        this.tell('messages', { chatId });
        this.tell('chats');
      }
    });
  }

  /** New keys are here. When that fails, a full catch-up tries again until it works. */
  private takeMail = () =>
    this.crypto.receive().catch(() => {
      if (this.isConnected) void this.sync();
    });

  private async expire(): Promise<void> {
    for (const chatId of await this.inLine(() => this.store.expire())) this.tell('messages', { chatId });
    // The time of one may have come, or its message is gone.
    if (this.promises.length) await this.inLine(() => this.keepPromises());
  }

  // ---- Chats

  async refreshChat(chatId: number): Promise<Chat | undefined> {
    try {
      const chat = await this.api.get<Chat>(`/chats/${chatId}`);
      await this.keepChat(chat);
      void this.lockAgain().catch(() => undefined);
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

  /** An answer may have left the server before the news that came here first. What only grows never goes back. */
  private notOlder(chat: Chat): Chat {
    const known = this.chats.get(chat.id);
    if (!known) return chat;
    const later = <T extends number | null | undefined>(now: T, before: T): T =>
      typeof now === 'number' && typeof before === 'number' && before > now ? before : now;
    const marks = <T extends { deliveredTo: Chat['mine']['deliveredTo'] | null; readTo: number | null }>(
      now: T,
      before: T,
    ): T => ({
      ...now,
      deliveredTo: later(now.deliveredTo, before.deliveredTo),
      readTo: later(now.readTo, before.readTo),
    });
    return {
      ...chat,
      lastNumber: later(chat.lastNumber, known.lastNumber),
      mine: marks(chat.mine, known.mine),
      members: chat.members.map((one) => {
        const before = known.members.find(({ person }) => person.id === one.person.id);
        return before ? marks(one, before) : one;
      }),
    };
  }

  async keepChat(answer: Chat): Promise<Chat> {
    const chat = this.notOlder(answer);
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
    if (change.clear) await this.inLine(() => this.keepPromises());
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
    more: Pick<Partial<Outgoing>, 'replyTo' | 'kind' | 'files'> = {},
  ): Promise<void> {
    const createdAt = new Date().toISOString();
    const row = {
      chatId,
      clientId: crypto.randomUUID(),
      kind: 'MESSAGE' as const,
      content,
      replyTo: null,
      createdAt,
      ...more,
    };
    await this.store.addOutgoing(row);
    await this.readOutbox();
    void this.empty();
  }

  // ---- Messages sent later. The server keeps them, so this device may be off when they leave.

  private readingLater: Promise<unknown> = Promise.resolve();

  /** Reads which messages wait. One at a time, so an old answer never takes the place of a new one. */
  readLater(): Promise<void> {
    const next = this.readingLater.then(async () => {
      const rows = await this.api.get<Omit<Later, 'content'>[]>('/me/later');
      const known = new Map(this.later.map((row) => [row.body.ciphertext, row.content]));
      const read = async (row: Omit<Later, 'content'>): Promise<Later> => {
        const before = known.get(row.body.ciphertext);
        if (before) return { ...row, content: before };
        const opened = await this.crypto.open(row, row.body, messageType);
        const isReal = opened.state === 'open' && opened.content.clientId === row.clientId;
        return { ...row, content: isReal ? opened.content.content : null };
      };
      this.later = await Promise.all(rows.map(read));
      await this.store.putNote('later', this.later);
      this.tell('later');
      void this.lockAgain().catch(() => undefined);
    });
    this.readingLater = next.catch(() => undefined);
    return next;
  }

  /** Keys came: what another device of mine wrote for later may have waited for one. */
  private async openLater(): Promise<void> {
    await this.readingLater;
    if (this.later.some(({ content }) => !content)) await this.readLater();
  }

  /** Needs a connection: from then on it is the server that sends it. Asked twice with one id, it waits once. */
  async sendLater(chatId: number, content: Content, sendAt: string, clientId: string): Promise<void> {
    const inside = { clientId, kind: 'MESSAGE', replyTo: null, content };
    await this.locked(chatId, messageType, inside, (body, keyRound) =>
      this.api.post(`/chats/${chatId}/later`, { clientId, keyRound, body, sendAt }),
    );
    await this.readLater();
  }

  /** Other words or another time. A time that is over means now. */
  changeLater = (row: Later, content: Content, sendAt: string): Promise<void> => this.putLater(row, content, sendAt);

  /** With `instead`, only while that is still what waits. So locking again never undoes a change of another device. */
  private async putLater(
    { id, chatId, clientId }: Later,
    content: Content,
    sendAt: string,
    instead?: string,
  ): Promise<void> {
    const inside = { clientId, kind: 'MESSAGE', replyTo: null, content };
    await this.locked(chatId, messageType, inside, (body, keyRound) =>
      this.api.put(`/me/later/${id}`, { keyRound, body, sendAt, instead }),
    );
    await this.readLater();
  }

  async cancelLater({ id }: Later): Promise<void> {
    await this.api.delete(`/me/later/${id}`);
    await this.readLater();
  }

  private lockingAgain: Promise<void> = Promise.resolve();

  /**
   * The devices in a chat changed, so what waits there would open for the old ones only. It is locked for those of
   * now. One that already failed stays as it is: its time is over, and its writer decides. One round after the other,
   * so a change in the middle of one is seen by the next.
   */
  private lockAgain(changedUserId?: number): Promise<void> {
    const next = this.lockingAgain.then(async () => {
      const waiting = this.later.filter(({ failedReason, content }) => !failedReason && content);
      if (!waiting.length || !this.isConnected || this.standing !== 'ready') return;
      if (changedUserId) {
        for (const chatId of new Set(waiting.map((row) => row.chatId))) {
          const isTheirs = this.chats.get(chatId)?.members.some(({ person }) => person.id === changedUserId);
          if (isTheirs) await this.keysChanged(chatId);
        }
      }
      const old = waiting.filter(({ chatId, keyRound }) => (this.chats.get(chatId)?.keyRound ?? keyRound) !== keyRound);
      for (const row of old) {
        // Refused, for example because I may not write there now. At its time the server says so.
        await this.putLater(row, row.content!, row.sendAt, row.body.ciphertext).catch(() => undefined);
      }
    });
    this.lockingAgain = next.catch(() => undefined);
    return next;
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
    const { chatId, clientId, kind, replyTo } = row;
    const files = await this.sendFiles(row);
    const content = files.length ? { ...row.content, files } : row.content;
    const path = `/chats/${chatId}/messages`;
    const ids = files.map(({ id }) => id);
    const envelope = await this.locked(
      chatId,
      messageType,
      content && { clientId, kind, replyTo, content },
      (body, keyRound) => this.api.post<Envelope>(path, { clientId, kind, keyRound, body, replyTo, files: ids }),
    );
    await this.inLine(() => this.sent(envelope, content));
  }

  /** Locks something for a chat and sends it. When somebody's devices changed since, it looks again and repeats. */
  async locked<T>(
    chatId: number,
    type: string,
    content: object | null,
    send: (body: Locked | null, keyRound: number) => Promise<T>,
  ): Promise<T> {
    for (let round = 0; ; round++) {
      const chat = this.chats.get(chatId);
      if (!chat) throw new Refusal('not_found', 404);
      try {
        return await send(content && (await this.lockFor(chat, type, content)), chat.keyRound);
      } catch (error) {
        if ((error as Refusal).code !== 'keys_changed' || round === 5) throw error;
        await this.keysChanged(chatId);
      }
    }
  }

  async keysChanged(chatId: number): Promise<void> {
    const chat = await this.keepChat(await this.api.get<Chat>(`/chats/${chatId}`));
    this.crypto.peopleChanged(chat.members.map(({ person }) => person.id));
  }

  /**
   * The server says who is in a chat. In a group everyone sees who came. A chat of two shows one name, so a third
   * person, or another one in their place, would be seen by nobody. Such a chat gets nothing from this device.
   */
  private async mustBeUs({ id, kind, members }: Chat): Promise<void> {
    const others = members.map(({ person }) => person.id).filter((one) => one !== this.account.id);
    const who = kind === 'GROUP' ? kind : `${kind}:${others.join()}`;
    const known = await this.store.note<string>(`who:${id}`);
    const isRight = kind === 'GROUP' || others.length === (kind === 'SELF' ? 0 : 1);
    if (!isRight || (known && known !== who)) throw new Refusal('chat_not_safe', 409);
    if (!known) await this.store.putNote(`who:${id}`, who);
  }

  /** Locks something for a chat, unless somebody in it became someone else. */
  async lockFor(chat: Chat, type: string, content: object) {
    await this.mustBeUs(chat);
    const ids = chat.members
      .filter(
        ({ state, person }) =>
          (state === 'ACTIVE' || (state === 'REQUESTED' && chat.kind === 'DIRECT')) && !person.isDeleted,
      )
      .map(({ person }) => person.id);
    const key = `round:${chat.id}`;
    const round = await this.store.note<number>(key);
    if (round !== undefined && round !== chat.keyRound) await this.crypto.renew(chat.id);
    if (round !== chat.keyRound) await this.store.putNote(key, chat.keyRound);
    const body = await this.crypto.lock(chat.id, ids, type, content);
    if ((await this.crypto.replaced(ids)).length) throw new Refusal('identity_replaced', 409);
    return body;
  }

  private async sent(envelope: Envelope, content: Content | null): Promise<void> {
    const { chatId, number, clientId } = envelope;
    const message: Message = {
      ...envelope,
      content,
      reading: 'open',
      isSure: true,
      waits: 0,
      pins: 0,
      words: wordsOf(
        [content?.text, content?.poll?.question, ...(content?.files ?? []).map(({ name }) => name)].join(' '),
      ),
    };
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

  // ---- After sending. These need a connection.

  private update = async (envelope: Envelope): Promise<void> => {
    await this.inLine(() => this.keepOne(envelope));
  };

  /** A message that is here already, as it is now. Runs in line. */
  private async keepOne(envelope: Envelope): Promise<void> {
    const { chatId, number } = envelope;
    const message = await this.unlock(envelope);
    await this.store.putMessages([message]);
    // What is stored may be better: open here before, or newer.
    await this.notePromises([(await this.store.message(chatId, number)) ?? message]);
    this.tell('messages', { chatId });
    this.tell('chats');
  }

  private at = ({ chatId, number }: Envelope) => `/chats/${chatId}/messages/${number}`;

  async edit(message: Message, text: string): Promise<void> {
    const { clientId, kind, replyTo } = message;
    const content = { ...message.content, text };
    await this.update(
      await this.locked(message.chatId, messageType, { clientId, kind, replyTo, content }, (body, keyRound) =>
        this.api.patch<Envelope>(this.at(message), { keyRound, body }),
      ),
    );
  }

  remove = async (message: Message) => this.update(await this.api.send<Envelope>('DELETE', this.at(message)));

  async react(message: Message, emoji: string | null): Promise<void> {
    const { chatId, clientId } = message;
    await this.update(
      await this.locked(chatId, reactionType, emoji === null ? null : { clientId, emoji }, (body, keyRound) =>
        this.api.put<Envelope>(`${this.at(message)}/reaction`, { keyRound, emoji: body }),
      ),
    );
  }

  vote = async (message: Message, choices: number[]) =>
    this.update(await this.api.put<Envelope>(`${this.at(message)}/votes`, { choices }));

  pin = async (message: Message, isOn: boolean) =>
    this.update(await this.api.send<Envelope>(isOn ? 'PUT' : 'DELETE', `${this.at(message)}/pin`));

  /** I will do what this message says, by this time. Asked again, it moves my promise. */
  promise = async (message: Message, dueAt: string) =>
    this.update(await this.api.put<Envelope>(`${this.at(message)}/promise`, { dueAt }));

  settle = async (message: Message, state: 'OPEN' | 'DONE' | 'DROPPED') =>
    this.update(await this.api.patch<Envelope>(`${this.at(message)}/promise`, { state }));

  /** Reads the whole list again. In line, so news that comes meanwhile is added after it. */
  readPromises = () =>
    this.inLine(async () => {
      const envelopes = await this.api.get<Envelope[]>('/me/promises');
      const known = new Map(this.promises.map((one) => [`${one.chatId}:${one.number}:${one.version}`, one]));
      this.promises = await Promise.all(
        envelopes.map(async (envelope) => {
          const message = await this.unlock(envelope);
          const before = known.get(`${message.chatId}:${message.number}:${message.version}`);
          return message.reading !== 'open' && before?.reading === 'open' ? before : message;
        }),
      );
      await this.keepPromises();
    });

  private async notePromises(messages: Message[]): Promise<void> {
    let isChanged = false;
    for (const message of messages) {
      const at = this.promises.findIndex(
        ({ chatId, number }) => chatId === message.chatId && number === message.number,
      );
      if (this.promises[at]?.version > message.version) continue;
      const { promise } = message;
      const isOpen = !!promise && !promise.doneAt && !promise.droppedAt && !message.isDeleted;
      if (at < 0 && !isOpen) continue;
      this.promises = this.promises.filter((_, index) => index !== at);
      if (isOpen) this.promises.push(message);
      isChanged = true;
    }
    if (isChanged) await this.keepPromises();
  }

  /** What a message said must not stay here after the message itself is gone. */
  private async keepPromises(): Promise<void> {
    const now = new Date().toISOString();
    this.promises = this.promises.filter(
      ({ chatId, number, disappearsAt }) =>
        !(disappearsAt && disappearsAt <= now) && number > (this.chats.get(chatId)?.mine.clearedTo ?? 0),
    );
    this.promises.sort((one, two) => one.promise!.dueAt.localeCompare(two.promise!.dueAt));
    await this.store.putNote('promises', this.promises);
    this.tell('promises');
  }

  /** Whoever left a chat keeps no promise in it, and neither does a message that is gone. */
  openPromises(chatId?: number): Message[] {
    const now = new Date().toISOString();
    return this.promises.filter((message) => {
      const chat = this.chats.get(message.chatId);
      if (!chat || (chatId && chat.id !== chatId) || chat.mine.state !== 'ACTIVE') return false;
      if (message.disappearsAt && message.disappearsAt <= now) return false;
      return this.isIn(chat, message.promise!.ownerId);
    });
  }

  isIn = (chat: Chat, userId: number) =>
    userId === this.account.id
      ? chat.mine.state === 'ACTIVE'
      : chat.members.some(({ person, state }) => person.id === userId && state === 'ACTIVE' && !person.isDeleted);

  async star(message: Message, isOn: boolean): Promise<void> {
    await this.api.send(isOn ? 'PUT' : 'DELETE', `${this.at(message)}/star`);
    await this.keepStar(`${message.chatId}:${message.number}`, isOn);
  }

  private async keepStar(key: string, isOn: boolean): Promise<void> {
    if (isOn) this.stars.add(key);
    else this.stars.delete(key);
    await this.store.putNote('stars', [...this.stars]);
    this.tell('messages', { chatId: Number(key.split(':')[0]) });
  }

  /** The same words and files in other chats. A file is copied on the server, still locked. */
  async forward({ content }: Message, chatIds: number[]): Promise<void> {
    if (!content) return;
    const { mentions: _, files = [], ...rest } = content;
    for (const chatId of chatIds) {
      const attached: Attached[] = [];
      for (const { id: old, ...file } of files) {
        const id = crypto.randomUUID();
        await this.api.post(`/files/${old}/copy`, { chatId, id });
        attached.push({ ...file, blob: new Blob(), sent: { ...file, id } });
      }
      await this.send(chatId, { ...rest, isForwarded: true }, { files: attached });
    }
  }

  // ---- Files

  /** Each file is remembered as sent before the next one starts, so a cut costs one file at most. */
  private async sendFiles(row: Outgoing): Promise<FileRef[]> {
    for (const file of row.files ?? []) {
      if (file.sent) continue;
      const { blob, sent: _, ...facts } = file;
      const { bytes, key } = this.crypto.lockFile(new Uint8Array(await blob.arrayBuffer()));
      const id = crypto.randomUUID();
      await this.api.put(`/chats/${row.chatId}/files/${id}`, new Blob([bytes]));
      await this.store.putFile(id, blob);
      file.sent = { ...facts, id, size: blob.size, key };
      await this.store.putOutgoing(row);
    }
    return (row.files ?? []).map(({ sent }) => sent!);
  }

  /** From this device, or from the server the first time. */
  async file({ id, key, type }: FileRef): Promise<Blob> {
    const known = await this.store.file(id);
    if (known) return known.type === type ? known : new Blob([known], { type });
    const bytes = new Uint8Array(await this.api.get<ArrayBuffer>(`/files/${id}`));
    const blob = new Blob([this.crypto.openFile(bytes, key)], { type });
    await this.store.putFile(id, blob);
    return blob;
  }

  // ---- Groups

  async createGroup(
    title: string,
    userIds: number[],
    about: string | null = null,
  ): Promise<{ chat: Chat; refused: number[] }> {
    const answer = await this.api.post<{ chat: Chat; refused: number[] }>('/chats/groups', { title, about, userIds });
    await this.keepChat(answer.chat);
    void this.sync();
    return answer;
  }

  async addMembers(chatId: number, userIds: number[]): Promise<number[]> {
    const { chat, refused } = await this.api.post<{ chat: Chat; refused: number[] }>(`/chats/${chatId}/members`, {
      userIds,
    });
    await this.keepChat(chat);
    return refused;
  }

  letIn = async (chatId: number, userId: number) =>
    this.keepChat(await this.api.post<Chat>(`/chats/${chatId}/members/${userId}/let-in`));
  removeMember = async (chatId: number, userId: number) =>
    this.keepChat(await this.api.send<Chat>('DELETE', `/chats/${chatId}/members/${userId}`));
  setRole = async (chatId: number, userId: number, role: Role) =>
    this.keepChat(await this.api.put<Chat>(`/chats/${chatId}/members/${userId}/role`, { role }));
  settings = async (chatId: number, settings: Settings) =>
    this.keepChat(await this.api.patch<Chat>(`/chats/${chatId}`, settings));

  async leave(chatId: number): Promise<void> {
    await this.api.post(`/chats/${chatId}/leave`);
    await this.refreshChat(chatId);
  }

  async joinGroup(code: string): Promise<Chat> {
    const chat = await this.keepChat(await this.api.post<Chat>('/chats/links/join', { code }));
    void this.sync();
    return chat;
  }

  // ---- This device

  readAccount = async () => this.keepAccount(await this.api.get<Account>('/me'));
  changeAccount = async (input: Partial<Account>) => this.keepAccount(await this.api.patch<Account>('/me', input));

  private keepAccount(account: Account): void {
    this.account = account;
    this.tell('account');
  }

  async signOut(): Promise<void> {
    await this.api.post('/auth/sign-out');
    this.gone();
  }

  /** Nothing of this account may stay here. Whoever opened the engine removes it. */
  gone = () => this.tell('signedOut');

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
