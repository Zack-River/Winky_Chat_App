import { createDecipheriv, createECDH, createPublicKey, type ECDH, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Pushed {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** Stands in for the push service of a browser's maker. It carries notifications and cannot open them. */
export class FakePushService {
  readonly got: Pushed[] = [];
  /** What it answers next. After these it takes everything. */
  answers: number[] = [];
  private server: Server;
  origin: string;

  static async open(): Promise<FakePushService> {
    const fake = new FakePushService();
    fake.server = createServer(async (request, reply) => {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part);
      fake.got.push({ path: request.url!, headers: request.headers, body: Buffer.concat(parts) });
      reply.writeHead(fake.answers.shift() ?? 201).end();
    });
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    const { port } = fake.server.address() as AddressInfo;
    fake.origin = `http://127.0.0.1:${port}`;
    process.env.PUSH_HOSTS = `127.0.0.1:${port}`;
    return fake;
  }

  to = (receiver: Receiver) => this.got.filter(({ path }) => path === receiver.path);
  close = () => this.server.close();
}

const derive = (key: Buffer, salt: Buffer, info: Buffer | string, size: number) =>
  Buffer.from(hkdfSync('sha256', key, salt, info, size));

/** The part of a browser that receives notifications, written from the standard (RFC 8291) and not from the library. */
export class Receiver {
  readonly path = `/push/${randomBytes(8).toString('hex')}`;
  private readonly keys: ECDH = createECDH('prime256v1');
  private readonly auth = randomBytes(16);

  constructor(private readonly service: FakePushService) {
    this.keys.generateKeys();
  }

  get subscription() {
    const keys = { p256dh: this.keys.getPublicKey().toString('base64url'), auth: this.auth.toString('base64url') };
    return { endpoint: this.service.origin + this.path, keys };
  }

  open({ body }: Pushed): Record<string, unknown> {
    const [salt, server] = [body.subarray(0, 16), body.subarray(21, 21 + body[20])];
    const mine = this.keys.getPublicKey();
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), mine, server]);
    const key = derive(this.keys.computeSecret(server), this.auth, info, 32);
    const locked = body.subarray(21 + body[20]);
    const opener = createDecipheriv(
      'aes-128-gcm',
      derive(key, salt, 'Content-Encoding: aes128gcm\0', 16),
      derive(key, salt, 'Content-Encoding: nonce\0', 12),
    ).setAuthTag(locked.subarray(-16));
    const text = Buffer.concat([opener.update(locked.subarray(0, -16)), opener.final()]).toString();
    return JSON.parse(text.slice(0, text.lastIndexOf('\u0002')));
  }

  /** Everything this browser was sent, opened. */
  read = () => this.service.to(this).map((one) => this.open(one));
}

/** Who signed the request, and for which service. Throws when the signature is wrong. */
export function signer({ headers }: Pushed): { aud: string; exp: number; sub: string; key: string } {
  const [, token, key] = /^vapid t=([^,]+), ?k=(.+)$/.exec(String(headers.authorization))!;
  const [head, claims, signature] = token.split('.');
  const point = Buffer.from(key, 'base64url');
  const [x, y] = [point.subarray(1, 33), point.subarray(33)].map((one) => one.toString('base64url'));
  const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' });
  const how = { key: publicKey, dsaEncoding: 'ieee-p1363' as const };
  if (!verify('sha256', Buffer.from(`${head}.${claims}`), how, Buffer.from(signature, 'base64url'))) {
    throw new Error('The signature is wrong');
  }
  return { ...JSON.parse(Buffer.from(claims, 'base64url').toString()), key };
}
