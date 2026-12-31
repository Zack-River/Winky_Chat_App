/**
 * Many invented devices that write to each other through the door, as real ones would. It measures the time from
 * the moment a message should leave until each other device has it, and counts what is missing or comes twice.
 *
 * Messages leave on a clock, not when the answer to the last one came. So a server that falls behind shows it.
 *
 *   node load/load.ts steps 100 200 400     so many messages a second, ten seconds each
 *   node load/load.ts crowd                 one group of 256
 *   node load/load.ts stop                  waits for a server to be stopped from outside
 *   node load/load.ts catch-up              devices that come back after 500 messages
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Agent, request } from 'node:http';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { io, type Socket } from 'socket.io-client';

const door = process.env.DOOR!;
const origin = process.env.ORIGIN!;
const [mode = 'steps', ...rest] = process.argv.slice(2);
const count = Number(process.env.DEVICES ?? 1000);
const agent = new Agent({ keepAlive: true, maxSockets: 256 });

interface Device {
  userId: number;
  cookie: string;
  socket?: Socket;
  chats: number[];
}
interface Chat {
  id: number;
  devices: Device[];
}

const db = new pg.Client(process.env.DATABASE_URL);
await db.connect();
const say = (line: object) => console.log(JSON.stringify(line));

/** The accounts are written straight into the database, because joining is slow on purpose. */
async function people(howMany: number): Promise<Device[]> {
  const run = randomBytes(4).toString('hex');
  const tokens = Array.from({ length: howMany }, () => randomBytes(32).toString('base64url'));
  const { rows: users } = await db.query(
    `INSERT INTO users (username, display_name) SELECT $1 || n, 'Load ' || n FROM generate_series(1, $2::int) n RETURNING id`,
    [`load_${run}_`, howMany],
  );
  const hashes = tokens.map((token) => createHash('sha256').update(token).digest('hex'));
  await db.query(
    `INSERT INTO devices (user_id, name, token_hash, expires_at)
     SELECT u, 'Load', decode(h, 'hex'), now() + interval '1 day' FROM unnest($1::int[], $2::text[]) AS t(u, h)`,
    [users.map(({ id }) => id), hashes],
  );
  return users.map(({ id }, n) => ({ userId: id, cookie: `winky_device=${tokens[n]}`, chats: [] }));
}

async function chat(devices: Device[]): Promise<Chat> {
  const ids = devices.map(({ userId }) => userId);
  const isPair = ids.length === 2;
  const { rows } = await db.query(
    `INSERT INTO chats (kind, pair_key, title, created_by) VALUES ($1::chat_kind, $2, $3, $4) RETURNING id`,
    [
      isPair ? 'DIRECT' : 'GROUP',
      isPair ? ids.toSorted((a, b) => a - b).join(':') : null,
      isPair ? null : 'Load',
      ids[0],
    ],
  );
  const { id } = rows[0];
  await db.query(
    `INSERT INTO members (chat_id, user_id, role) SELECT $1, u, (CASE WHEN n = 1 AND NOT $3 THEN 'OWNER' ELSE 'MEMBER' END)::member_role
     FROM unnest($2::int[]) WITH ORDINALITY AS t(u, n)`,
    [id, ids, isPair],
  );
  for (const device of devices) device.chats.push(id);
  return { id, devices };
}

function ask(device: Device, method: string, path: string, body?: object): Promise<{ status: number; body: any }> {
  const text = body && JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const sent = request(
      `${door}/api${path}`,
      {
        method,
        agent,
        timeout: 20_000,
        headers: {
          cookie: device.cookie,
          ...(text && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }),
        },
      },
      (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part) => parts.push(part));
        answer.on('error', reject);
        answer.on('end', () => {
          const got = Buffer.concat(parts).toString();
          const isJson = answer.headers['content-type']?.includes('json');
          resolve({ status: answer.statusCode!, body: isJson && got ? JSON.parse(got) : undefined });
        });
      },
    );
    sent.on('timeout', () => sent.destroy(new Error('timeout')));
    sent.on('error', reject);
    sent.end(text);
  });
}

/** What each device got: which numbers of which chat, and how long the known ones took. */
const heard = new Map<Device, Map<string, number>>();
const leftAt = new Map<string, number>();
let delays: number[] = [];
const take = (device: Device, { chatId, number, clientId }: any, isLive = true) => {
  const mine = heard.get(device)!;
  const key = `${chatId}:${number}`;
  const times = mine.get(key) ?? 0;
  if (!isLive && times) return; // Asking again gives the same ones again.
  mine.set(key, times + 1);
  const left = leftAt.get(clientId);
  if (left && !times) delays.push(performance.now() - left);
};

function connect(device: Device): Promise<void> {
  heard.set(device, new Map());
  return new Promise((resolve, reject) => {
    const socket = io(door, {
      path: '/api/live',
      transports: ['websocket'],
      forceNew: true,
      reconnectionDelay: 200,
      reconnectionDelayMax: 1000,
      extraHeaders: { cookie: device.cookie, origin },
    });
    device.socket = socket;
    socket.on('message', (message) => take(device, message));
    socket.once('ready', resolve);
    socket.once('connect_error', (error) => reject(error));
  });
}

async function connectAll(devices: Device[]): Promise<void> {
  const start = performance.now();
  for (let n = 0; n < devices.length; n += 50) await Promise.all(devices.slice(n, n + 50).map(connect));
  say({ connected: devices.length, seconds: round((performance.now() - start) / 1000) });
}

const round = (value: number) => Math.round(value * 10) / 10;
const spread = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (part: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0);
  return { half: at(0.5), p95: at(0.95), p99: at(0.99), most: at(1) };
};

const body = () => ({
  algorithm: 'm.megolm.v1.aes-sha2',
  ciphertext: randomBytes(150).toString('base64'),
  sender_key: 'k'.repeat(43),
  session_id: 's'.repeat(43),
  device_id: 'D1',
});

interface Sent {
  chat: Chat;
  from: Device;
  number?: number;
  took: number;
  tries: number;
}
/** Sends as the app does: the same message again, under the same name, until there is an answer. */
async function send(where: Chat, from: Device, at: number): Promise<Sent> {
  const clientId = randomUUID();
  leftAt.set(clientId, at);
  const message = { clientId, keyRound: 1, body: body() };
  for (let tries = 1; ; tries += 1) {
    const answer = await ask(from, 'POST', `/chats/${where.id}/messages`, message).catch(() => ({
      status: 0,
      body: undefined,
    }));
    if (answer.status === 200) {
      // The answer says its number, so this device has it too.
      heard.get(from)!.set(`${where.id}:${answer.body.number}`, 1);
      return { chat: where, from, number: answer.body.number, took: performance.now() - at, tries };
    }
    if (tries === 1) failures.set(answer.status, (failures.get(answer.status) ?? 0) + 1);
    if (tries === 20) return { chat: where, from, took: performance.now() - at, tries };
    await sleep(300);
  }
}
const failures = new Map<number, number>();

const pick = <T>(all: T[]): T => all[Math.floor(Math.random() * all.length)];

/** So many messages a second, for so long. Then it waits until everybody has everything. */
async function pressure(rate: number, seconds: number, pairs: Chat[], groups: Chat[], settle = 15_000) {
  delays = [];
  failures.clear();
  const lag = monitorEventLoopDelay({ resolution: 5 });
  lag.enable();
  const start = performance.now();
  const sending: Promise<Sent>[] = [];
  for (let n = 0; n < rate * seconds; n += 1) {
    const at = start + (n * 1000) / rate;
    const wait = at - performance.now();
    if (wait > 1) await sleep(wait);
    const where = Math.random() < 0.8 ? pick(pairs) : pick(groups);
    sending.push(send(where, pick(where.devices), at));
  }
  const sent = await Promise.all(sending);
  const took = (performance.now() - start) / 1000;
  const missing = () => {
    let none = 0;
    for (const {
      chat: { id, devices },
      from,
      number,
    } of sent) {
      if (number) for (const one of devices) if (one !== from && !heard.get(one)!.has(`${id}:${number}`)) none += 1;
    }
    return none;
  };
  for (const end = Date.now() + settle; missing() && Date.now() < end;) await sleep(100);
  lag.disable();
  const refused = sent.filter(({ number }) => !number).length;
  const line = {
    rate,
    sent: sent.length,
    seconds: round(took),
    delivered: delays.length,
    answered_ms: spread(sent.map((one) => one.took)),
    arrived_ms: spread(delays),
    failed_first: Object.fromEntries(failures),
    refused,
    missing: missing(),
    twice: [...heard.values()].reduce((sum, mine) => sum + [...mine.values()].filter((times) => times > 1).length, 0),
    // When this is high, the one who measures is the slow one.
    own_lag_ms: round(lag.percentile(99) / 1e6),
  };
  say(line);
  return { line, sent, missing };
}

async function town(): Promise<{ all: Device[]; pairs: Chat[]; groups: Chat[] }> {
  const all = await people(count);
  const pairs: Chat[] = [];
  const groups: Chat[] = [];
  for (let n = 0; n + 1 < all.length; n += 2) pairs.push(await chat([all[n], all[n + 1]]));
  for (let n = 0; n + 20 <= all.length; n += 20) groups.push(await chat(all.slice(n, n + 20)));
  await db.query('ANALYZE');
  await connectAll(all);
  return { all, pairs, groups };
}

if (mode === 'steps') {
  const { pairs, groups } = await town();
  await pressure(20, 3, pairs, groups); // Everything warm first.
  for (const rate of rest.map(Number)) {
    const { line } = await pressure(rate, 10, pairs, groups);
    if (line.answered_ms.half > 3000) break;
  }
}

if (mode === 'crowd') {
  const all = await people(256);
  const group = await chat(all);
  await connectAll(all);
  const last: number[] = [];
  for (let n = 0; n < 20; n += 1) {
    delays = [];
    await send(group, pick(all), performance.now());
    for (const end = Date.now() + 5000; delays.length < 255 && Date.now() < end;) await sleep(2);
    last.push(Math.max(...delays));
    if (delays.length !== 255) say({ missing: 255 - delays.length });
  }
  say({ group: 256, until_the_last_has_it_ms: spread(last) });
}

if (mode === 'stop') {
  const { all, pairs, groups } = await town();
  let lost = 0;
  const away: number[] = [];
  const catching: Promise<unknown>[] = [];
  for (const device of all) {
    let since = 0;
    device.socket!.on('disconnect', (reason) => {
      lost += 1;
      since = performance.now();
      // A server that says goodbye ends the connection for good, so the device opens a new one, as the app does.
      if (reason === 'io server disconnect') device.socket!.connect();
    });
    device.socket!.on('ready', () => {
      away.push(performance.now() - since);
      const have: Record<string, [number, number]> = {};
      for (const id of device.chats) {
        let to = 0;
        while (heard.get(device)!.has(`${id}:${to + 1}`)) to += 1;
        have[id] = [to, 0];
      }
      const again = async (tries = 0): Promise<void> => {
        const answer = await ask(device, 'POST', '/sync', { have }).catch(() => ({ status: 0, body: undefined }));
        if (answer.status === 200) for (const one of answer.body.messages) take(device, one, false);
        else if (tries < 20) return sleep(300).then(() => again(tries + 1));
      };
      catching.push(again());
    });
  }
  say({ now: 'stop one' });
  const { sent, missing } = await pressure(100, 20, pairs, groups, 20_000);
  await Promise.all(catching);
  say({
    connections_ended: lost,
    away_ms: spread(away),
    connected_again: all.filter(({ socket }) => socket!.connected).length,
    sent_again: sent.filter(({ tries }) => tries > 1).length,
    never_accepted: sent.filter(({ number }) => !number).length,
    never_arrived: missing(),
  });
}

if (mode === 'catch-up') {
  const all = await people(100);
  const pairs = Array.from({ length: 50 }, (_, n) => [all[n * 2], all[n * 2 + 1]]);
  const chats = await Promise.all(pairs.map(async (two) => chat(two)));
  const text = JSON.stringify(body());
  for (const { id, devices } of chats) {
    await db.query(
      `INSERT INTO messages (chat_id, number, sender_id, client_id, key_round, body_locked, sent_at)
       SELECT $1, n, $2, gen_random_uuid(), 1, $3, now() FROM generate_series(1, 500) n`,
      [id, devices[0].userId, text],
    );
    await db.query('UPDATE chats SET last_number = 500, last_message_at = now() WHERE id = $1', [id]);
  }
  await db.query('ANALYZE');
  const back = async (device: Device) => {
    const at = performance.now();
    let to = 0;
    for (let more = true; more;) {
      const answer = await ask(device, 'POST', '/sync', { have: { [device.chats[0]]: [to, 0] } });
      if (answer.status !== 200) throw new Error(`sync: ${answer.status}`);
      to += answer.body.messages.length;
      more = answer.body.more;
    }
    if (to !== 500) throw new Error(`Only ${to} of 500`);
    return performance.now() - at;
  };
  await back(all[0]);
  const alone: number[] = [];
  for (const { devices } of chats.slice(0, 10)) alone.push(await back(devices[1]));
  say({ missed: 500, one_alone_ms: spread(alone) });
  say({ missed: 500, fifty_at_once_ms: spread(await Promise.all(chats.map(({ devices }) => back(devices[1])))) });
}

await db.end();
process.exit(0);
