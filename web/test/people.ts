import 'fake-indexeddb/auto';
import pg from 'pg';
import { io } from 'socket.io-client';
import { Api, type Fetch } from '../src/engine/api.ts';
import { Engine } from '../src/engine/engine.ts';
import type { Message } from '../src/engine/types.ts';

export const server = process.env.API_URL!;
const origin = process.env.PUBLIC_URL!;
export const secret = 'correct horse battery';
/** The database outlives a run, so each run has names and addresses of its own. */
const run = Math.floor(Math.random() * 2 ** 32).toString(36);
const block = Math.floor(Math.random() * 250);
let count = 0;

/** One device: its own cookie, its own store, and a network that a test can cut. */
export class Device {
  cookie = '';
  isOffline = false;
  /** Runs before a request leaves. */
  before?: (url: string, init: RequestInit) => Promise<void> | void;
  /** Loses the answer: the server did the work, and this device never hears of it. */
  loseAnswer?: (url: string) => boolean;
  engine!: Engine;
  private readonly address = `10.${block}.${++count >> 8}.${count & 255}`;
  private readonly storeId = `${run}-${count}`;
  readonly api: Api;

  constructor() {
    const send: Fetch = async (url, init) => {
      await this.before?.(url, init);
      if (this.isOffline) throw new TypeError('offline');
      const headers = { ...(init.headers as object), cookie: this.cookie, 'x-forwarded-for': this.address };
      const answer = await fetch(url, { ...init, headers });
      const set = answer.headers.getSetCookie()[0];
      if (set) this.cookie = set.split(';')[0];
      if (this.loseAnswer?.(url)) throw new TypeError('lost');
      return answer;
    };
    this.api = new Api(server, send);
  }

  async join(username: string): Promise<this> {
    await this.api.post('/auth/join', { username, name: username, password: secret, language: 'en' });
    return this.open();
  }

  async signIn(username: string): Promise<this> {
    await this.api.post('/auth/sign-in', { username, password: secret });
    return this.open();
  }

  /** Opens the app, or opens it again with what the device kept. */
  async open(): Promise<this> {
    const known = this.engine?.account;
    this.engine = await Engine.open(
      {
        api: this.api,
        connect: () =>
          io(server, {
            path: '/api/live',
            transports: ['websocket'],
            forceNew: true,
            reconnectionDelay: 100,
            extraHeaders: { cookie: this.cookie, origin },
          }),
        storeName: () => `winky-${this.storeId}`,
        keepKeys: true,
      },
      known,
    );
    this.engine.start();
    if (!this.isOffline) await until(() => this.engine.isSynced);
    return this;
  }

  cut(): void {
    this.isOffline = true;
    this.engine['socket']!.disconnect();
    this.engine['setConnected'](false);
  }

  reconnect(): void {
    this.isOffline = false;
    this.engine['socket']!.connect();
  }

  async back(): Promise<void> {
    this.reconnect();
    await until(() => this.engine.isSynced && !this.engine['sending']);
  }

  /** Every message of a chat, as this person reads it. */
  async reads(chatId: number): Promise<string[]> {
    return (await this.messages(chatId)).map(({ content, reading, kind }) =>
      reading === 'open' ? (content?.text ?? kind) : `(${reading})`,
    );
  }

  messages = (chatId: number): Promise<Message[]> => this.engine.store.page(chatId, Infinity, 100_000);

  /** Writes and waits until the server has it. */
  async says(chatId: number, text: string): Promise<void> {
    await this.engine.send(chatId, { text });
    await until(() => !this.engine.outbox.some(({ refused }) => !refused));
  }
}

export async function until(
  isTrue: () => unknown | Promise<unknown>,
  what = 'it to happen',
  wait = 12_000,
): Promise<void> {
  for (const end = Date.now() + wait; ; await new Promise((resolve) => setTimeout(resolve, 20))) {
    if (await isTrue()) return;
    if (Date.now() > end) throw new Error(`Waited too long for ${what}: ${isTrue}`);
  }
}

export const eventually = async (read: () => Promise<unknown>, wanted: unknown) => {
  await until(async () => JSON.stringify(await read()) === JSON.stringify(wanted), 'it', 5000).catch(() => undefined);
  expect(await read()).toEqual(wanted);
};

export const person = (username: string) => new Device().join(`${username}_${run}`);

/** Two people who are contacts, and their chat. */
export async function pair(one: string, two: string): Promise<[Device, Device, number]> {
  const [a, b] = await Promise.all([person(one), person(two)]);
  await b.api.put(`/contacts/${a.engine.account.id}`);
  const { id } = await a.engine.openDirect(b.engine.account.id);
  await b.engine.sync();
  return [a, b, id];
}

const databases: pg.Client[] = [];
export async function database(): Promise<pg.Client> {
  const client = new pg.Client(process.env.DATABASE_URL);
  await client.connect();
  databases.push(client);
  return client;
}
afterAll(() => Promise.all(databases.map((client) => client.end())));
