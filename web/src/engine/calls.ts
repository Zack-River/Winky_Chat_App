import { Refusal } from './api.ts';
import type { Engine } from './engine.ts';
import type { Call, Locked } from './types.ts';

const callType = 'winky.call';

export interface Entered {
  call: Call;
  /** Opens the door of the call server, for a short time and for this call only. */
  token: string;
}

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (text: string) => Uint8Array.from(atob(text), (one) => one.charCodeAt(0));

/**
 * The calls that run in my chats, and their keys. A call's key is made on a device and travels locked like a
 * message, so the server passes it on and cannot use it. This part knows nothing about sound and pictures.
 */
export class Calls {
  readonly running = new Map<string, Call>();
  private asking?: Promise<void>;
  private again = false;
  private later?: ReturnType<typeof setTimeout>;
  /** The newest key seen in each call. An older one is never taken again. */
  private readonly newest = new Map<string, number>();
  private readonly renewing = new Set<string>();

  constructor(
    private readonly engine: Engine,
    private readonly tell: () => void,
  ) {}

  close = () => clearTimeout(this.later);

  ofChat = (chatId: number) => [...this.running.values()].find((call) => call.chatId === chatId);
  /** Whether this very device is in it. */
  isHere = (call: Call) => call.people.some(({ deviceId }) => deviceId === this.engine.account.deviceId);

  /** Asks which calls run now. A second question while one is on its way makes it ask once more. */
  refresh(): Promise<void> {
    if (this.asking) {
      this.again = true;
      return this.asking;
    }
    this.asking = (async () => {
      do {
        this.again = false;
        const calls = await this.engine.api.get<Call[]>('/calls');
        this.running.clear();
        for (const call of calls) this.running.set(call.id, call);
      } while (this.again);
    })().finally(() => (this.asking = undefined));
    return this.asking.then(() => {
      this.tell();
      clearTimeout(this.later);
      const calls = [...this.running.values()];
      // Ringing ends after a while, also when no news say so.
      if (calls.some(({ isRinging }) => isRinging)) this.later = setTimeout(() => void this.look(), 15_000);
      for (const call of calls) if (call.isKeyOld && this.isHere(call)) void this.renew(call);
    });
  }
  look = () => this.refresh().catch(() => undefined);

  async start(chatId: number, withVideo: boolean): Promise<Entered> {
    const id = crypto.randomUUID();
    const content = { callId: id, number: 1, key: this.makeKey() };
    return this.entered(
      await this.engine.locked(chatId, callType, content, (key, keyRound) =>
        this.engine.api.post<Entered>(`/chats/${chatId}/call`, { id, withVideo, keyRound, key }),
      ),
    );
  }

  join = async (id: string) => this.entered(await this.engine.api.post<Entered>(`/calls/${id}/join`));

  async leave(id: string): Promise<void> {
    this.running.delete(id);
    this.tell();
    await this.engine.api.post(`/calls/${id}/leave`).catch((error: Refusal) => {
      if (error.code !== 'call_over') throw error;
    });
    await this.look();
  }

  async refuse(id: string): Promise<void> {
    const call = this.running.get(id);
    if (call) this.running.set(id, { ...call, isRinging: false });
    this.tell();
    await this.engine.api.post(`/calls/${id}/refuse`).catch((error: Refusal) => {
      if (error.code !== 'call_over') throw error;
    });
  }

  /** The key of a call, or nothing while it has not come yet. A key that is not for this call is refused. */
  async keyOf({ id, chatId, key }: Call): Promise<{ number: number; bytes: Uint8Array<ArrayBuffer> } | undefined> {
    if (!key.body) return undefined;
    const opened = await this.engine.crypto.open({ chatId, senderId: key.userId }, key.body as Locked, callType);
    if (opened.state === 'waiting' || (opened.state === 'broken' && opened.mayChange)) return undefined;
    const isRight =
      opened.state === 'open' &&
      opened.isSure &&
      opened.content.callId === id &&
      opened.content.number === key.number &&
      key.number >= (this.newest.get(id) ?? 0);
    if (!isRight) throw new Refusal('call_not_safe', 422);
    this.newest.set(id, key.number);
    return { number: key.number, bytes: decode(opened.content.key) };
  }

  private entered(entered: Entered): Entered {
    // An answer that is on its way now may be older than this.
    if (this.asking) this.again = true;
    this.running.set(entered.call.id, entered.call);
    this.tell();
    if (entered.call.isKeyOld) void this.renew(entered.call);
    return entered;
  }

  private makeKey = () => encode(crypto.getRandomValues(new Uint8Array(32)));

  /** The people or their devices changed. Everyone in the call offers a new key, and the server takes one. */
  private async renew({ id, chatId, key }: Call): Promise<void> {
    if (this.renewing.has(id)) return;
    this.renewing.add(id);
    const number = key.number + 1;
    try {
      await this.engine.keysChanged(chatId);
      await this.engine.locked(chatId, callType, { callId: id, number, key: this.makeKey() }, (body, keyRound) =>
        this.engine.api.put(`/calls/${id}/key`, { number, keyRound, key: body }),
      );
    } catch (error) {
      const { code, isPassing } = error as Refusal;
      // Somebody in the chat has new keys that I have not accepted. Nobody new may listen until I do.
      if (code === 'identity_replaced') await this.leave(id).catch(() => undefined);
      else if (isPassing) setTimeout(() => void this.look(), 2000);
    } finally {
      this.renewing.delete(id);
    }
    await this.look();
  }
}
