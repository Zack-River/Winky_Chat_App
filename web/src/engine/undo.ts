import { type IDBPDatabase, openDB } from 'idb';

/**
 * The library takes a delivery of keys in two steps: it moves its session with the sender forward, then it
 * saves the message keys that came. A page that closes between the two loses them, because a session opens
 * each letter only once. So the account and those sessions are copied before a delivery, and put back when
 * the delivery never ended. The server still holds it, and gives it again.
 */
interface Before {
  account: unknown;
  senders: string[];
  sessions: [IDBValidKey, unknown][];
}
const copy = 'winky-before-delivery';
const nameOf = (store: string) => `${store}::matrix-sdk-crypto`;
/** Each session is kept under its sender's key, followed by its own name. */
const from = (sender: string) => IDBKeyRange.bound(sender, `${sender}\uffff`);

async function withStore(store: string, work: (db: IDBPDatabase) => Promise<unknown>): Promise<void> {
  const db = await openDB(nameOf(store));
  try {
    await work(db);
  } finally {
    db.close();
  }
}

export const beforeDelivery = (store: string, events: { content?: { sender_key?: string } }[]) =>
  withStore(store, async (db) => {
    const senders = [...new Set(events.flatMap(({ content }) => content?.sender_key ?? []))];
    const tx = db.transaction(['core', 'session'], 'readwrite');
    const before: Before = { account: await tx.objectStore('core').get('account'), senders, sessions: [] };
    for (const sender of senders) {
      const [keys, values] = await Promise.all([
        tx.objectStore('session').getAllKeys(from(sender)),
        tx.objectStore('session').getAll(from(sender)),
      ]);
      keys.forEach((key, at) => before.sessions.push([key, values[at]]));
    }
    await tx.objectStore('core').put(before, copy);
    await tx.done;
  });

export const afterDelivery = (store: string) => withStore(store, (db) => db.delete('core', copy));

/** Runs before the library opens its store. */
export async function undoHalfDelivery(store: string): Promise<void> {
  const all = await indexedDB.databases();
  if (!all.some(({ name }) => name === nameOf(store))) return;
  await withStore(store, async (db) => {
    if (!db.objectStoreNames.contains('core')) return;
    const tx = db.transaction(['core', 'session'], 'readwrite');
    const before: Before | undefined = await tx.objectStore('core').get(copy);
    if (before) {
      for (const sender of before.senders) await tx.objectStore('session').delete(from(sender));
      for (const [key, value] of before.sessions) await tx.objectStore('session').put(value, key);
      if (before.account) await tx.objectStore('core').put(before.account, 'account');
      await tx.objectStore('core').delete(copy);
    }
    await tx.done;
  });
}
