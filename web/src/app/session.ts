import { io } from 'socket.io-client';
import { Api, type Refusal } from '../engine/api.ts';
import { Engine } from '../engine/engine.ts';
import type { Account } from '../engine/types.ts';
import { stop } from './push.ts';

export const api = new Api();
const nameOf = ({ id, deviceId }: Account) => `winky-${id}-${deviceId}`;
const known = (): Account | undefined => {
  try {
    return JSON.parse(localStorage.getItem('account') ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
};

/** Opens what this device has. The network is needed only the first time. */
export async function openEngine(): Promise<Engine | undefined> {
  const connect = () => {
    const socket = io({ path: '/api/live', transports: ['websocket'], reconnectionDelayMax: 10_000 });
    // The browser knows at once. The connection itself notices only when its next sign of life is missing.
    window.addEventListener('offline', () => socket.disconnect());
    window.addEventListener('online', () => socket.connect());
    return socket;
  };
  try {
    const engine = await Engine.open({ api, connect, storeName: nameOf, keepKeys: true }, known());
    const remember = () => localStorage.setItem('account', JSON.stringify(engine.account));
    remember();
    engine.on('account', remember);
    engine.start();
    void navigator.storage?.persist?.();
    return engine;
  } catch (error) {
    if ((error as Refusal).status !== 401) throw error;
    await forget();
    return undefined;
  }
}

/** What I began to write in a chat. Kept at once, so closing the page in the middle of a word loses nothing. */
export const drafts = {
  get: (chatId: number) => localStorage.getItem(`draft:${chatId}`) ?? '',
  set: (chatId: number, text: string) =>
    text ? localStorage.setItem(`draft:${chatId}`, text) : localStorage.removeItem(`draft:${chatId}`),
};

/** Removes everything this device kept: messages, files, drafts and keys. */
export async function forget(): Promise<void> {
  await stop().catch(() => undefined);
  const own = Object.keys(localStorage).filter((key) => key === 'account' || key.startsWith('draft:'));
  own.forEach((key) => localStorage.removeItem(key));
  const all = await indexedDB.databases();
  await Promise.all(
    all
      .filter(({ name }) => name?.startsWith('winky-'))
      .map(
        ({ name }) =>
          new Promise((resolve) => {
            const work = indexedDB.deleteDatabase(name!);
            work.onsuccess = work.onerror = work.onblocked = resolve;
          }),
      ),
  );
}

/**
 * Two tabs must never use the same keys at once, or their counters would run apart.
 * The browser gives the lock to one tab. Another may take it over, and the first is told.
 */
export function holdKeys(isTaking: boolean, onLost: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request('winky-keys', isTaking ? { steal: true } : { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock ? new Promise(() => undefined) : undefined;
      })
      .catch(onLost);
  });
}

// ---- Passkeys, with the browser's own functions

export async function signInWithPasskey(): Promise<void> {
  const { ticket, options } = await api.post('/auth/passkey/start');
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
  const proof = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential;
  await api.post('/auth/passkey', { ticket, response: proof.toJSON() });
}

export async function addPasskey(password: string): Promise<void> {
  const options = await api.post('/me/passkeys/start', { password });
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options);
  const made = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential;
  const name = navigator.platform || 'Passkey';
  await api.post('/me/passkeys', { name, response: made.toJSON() });
}
