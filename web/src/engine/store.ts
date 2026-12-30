import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { Chat, Message, Outgoing } from './types.ts';
import { wordsOf } from './words.ts';

/** What this device holds of a chat: every message from one number to another, without a hole. */
export interface Held {
  chatId: number;
  from: number;
  to: number;
  change: number;
}

interface Shape extends DBSchema {
  chats: { key: number; value: Chat };
  held: { key: number; value: Held };
  messages: {
    key: [number, number];
    value: Message;
    indexes: { client: [number, string]; words: string; waiting: [number, string] };
  };
  outbox: { key: number; value: Outgoing };
  notes: { key: string; value: unknown };
}

/** This device's own copy: chats, messages and what still has to be sent. It works without the internet. */
export class Store {
  private constructor(private readonly db: IDBPDatabase<Shape>) {}

  static async open(name: string): Promise<Store> {
    const db = await openDB<Shape>(name, 1, {
      upgrade(fresh) {
        fresh.createObjectStore('chats', { keyPath: 'id' });
        fresh.createObjectStore('held', { keyPath: 'chatId' });
        const messages = fresh.createObjectStore('messages', { keyPath: ['chatId', 'number'] });
        messages.createIndex('client', ['chatId', 'clientId'], { unique: true });
        messages.createIndex('words', 'words', { multiEntry: true });
        messages.createIndex('waiting', ['chatId', 'reading']);
        fresh.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
        fresh.createObjectStore('notes');
      },
    });
    return new Store(db);
  }

  close = () => this.db.close();

  chats = () => this.db.getAll('chats');
  putChat = (chat: Chat) => this.db.put('chats', chat);
  async putChats(chats: Chat[]): Promise<void> {
    const tx = this.db.transaction('chats', 'readwrite');
    await tx.store.clear();
    await Promise.all([...chats.map((chat) => tx.store.put(chat)), tx.done]);
  }

  allHeld = () => this.db.getAll('held');
  held = (chatId: number) => this.db.get('held', chatId);

  /** Messages and the note of what is held change together, so a crash never leaves a hole. */
  async putMessages(messages: Message[], held?: Held, sentClientIds: string[] = []): Promise<void> {
    const tx = this.db.transaction(['messages', 'held', 'outbox'], 'readwrite');
    const store = tx.objectStore('messages');
    for (const message of messages) {
      const known = await store.get([message.chatId, message.number]);
      if (known && known.version > message.version) continue;
      // A message that is open here stays open, even when it comes again without a key.
      const isBetter =
        known?.reading === 'open' &&
        message.reading !== 'open' &&
        known.version === message.version &&
        !message.isDeleted;
      const twin = await store.index('client').getKey([message.chatId, message.clientId]);
      if (twin && twin[1] !== message.number) continue;
      await store.put(
        isBetter
          ? { ...message, content: known.content, words: known.words, reading: 'open', isSure: known.isSure }
          : message,
      );
    }
    if (held) await tx.objectStore('held').put(held);
    if (sentClientIds.length) {
      for (let row = await tx.objectStore('outbox').openCursor(); row; row = await row.continue()) {
        if (sentClientIds.includes(row.value.clientId)) await row.delete();
      }
    }
    await tx.done;
  }

  message = (chatId: number, number: number) => this.db.get('messages', [chatId, number]);

  /** One page that ends before a number, oldest first. */
  async page(chatId: number, before = Infinity, size = 50, from = 0): Promise<Message[]> {
    if (before <= from) return [];
    const range = IDBKeyRange.bound([chatId, from], [chatId, before], false, true);
    const page: Message[] = [];
    for (
      let row = await this.db.transaction('messages').store.openCursor(range, 'prev');
      row && page.length < size;
      row = await row.continue()
    ) {
      page.push(row.value);
    }
    return page.toReversed();
  }

  waiting = (chatId: number) => this.db.getAllFromIndex('messages', 'waiting', [chatId, 'waiting']);

  /** Messages that hold every typed word. The last one may be half typed. */
  async search(text: string, chatId?: number, most = 100): Promise<Message[]> {
    const wanted = wordsOf(text);
    if (!wanted.length) return [];
    // The longest word is the rarest, so it leaves the fewest messages to look at.
    const [first] = wanted.toSorted((one, two) => two.length - one.length);
    const range = IDBKeyRange.bound(first, `${first}\uffff`);
    const found = new Map<string, Message>();
    for (
      let row = await this.db.transaction('messages').store.index('words').openCursor(range);
      row;
      row = await row.continue()
    ) {
      const message = row.value;
      if (chatId && message.chatId !== chatId) continue;
      if (wanted.every((word) => message.words.some((one) => one.startsWith(word)))) {
        found.set(row.primaryKey.join(':'), message);
      }
    }
    return [...found.values()].toSorted((one, two) => two.sentAt.localeCompare(one.sentAt)).slice(0, most);
  }

  async clear(chatId: number, upTo: number): Promise<void> {
    await this.db.delete('messages', IDBKeyRange.bound([chatId, 0], [chatId, upTo]));
  }

  outbox = () => this.db.getAll('outbox');
  addOutgoing = (row: Outgoing) => this.db.add('outbox', row);
  putOutgoing = (row: Outgoing) => this.db.put('outbox', row);
  dropOutgoing = (id: number) => this.db.delete('outbox', id);

  note = <T>(key: string) => this.db.get('notes', key) as Promise<T | undefined>;
  putNote = (key: string, value: unknown) => this.db.put('notes', value, key);
}
