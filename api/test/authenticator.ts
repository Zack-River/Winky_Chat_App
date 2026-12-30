import { createHash, type KeyPairKeyObjectResult, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest();
const cbor = (value: unknown): Buffer => {
  const head = (type: number, size: number) =>
    size < 24
      ? Buffer.from([(type << 5) | size])
      : size < 256
        ? Buffer.from([(type << 5) | 24, size])
        : Buffer.from([(type << 5) | 25, size >> 8, size & 255]);
  if (typeof value === 'number') return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const map = value as Map<unknown, unknown>;
  return Buffer.concat([head(5, map.size), ...[...map].flat().map(cbor)]);
};

/** A fingerprint reader made of code, for one passkey. */
export class Authenticator {
  private readonly keys: KeyPairKeyObjectResult;
  readonly id: Buffer;
  private count = 0;

  constructor(
    private readonly site: string,
    private readonly origin: string,
    copyOf?: Authenticator,
  ) {
    this.keys = copyOf?.keys ?? generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.id = copyOf?.id ?? randomBytes(32);
  }

  private data(flags: number, extra = Buffer.alloc(0)): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(++this.count);
    return Buffer.concat([sha(this.site), Buffer.from([flags]), counter, extra]);
  }

  private client = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: this.origin }));

  create({ challenge }: { challenge: string }) {
    const { x, y } = this.keys.publicKey.export({ format: 'jwk' });
    const key = cbor(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(x!, 'base64url')],
        [-3, Buffer.from(y!, 'base64url')],
      ]),
    );
    const authData = this.data(0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, 32]), this.id, key]));
    const attestation = cbor(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id.toString('base64url'),
      rawId: this.id.toString('base64url'),
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: this.client('webauthn.create', challenge).toString('base64url'),
        attestationObject: attestation.toString('base64url'),
      },
    };
  }

  get({ challenge }: { challenge: string }) {
    const client = this.client('webauthn.get', challenge);
    const authenticatorData = this.data(0x05);
    const signature = sign('sha256', Buffer.concat([authenticatorData, sha(client)]), this.keys.privateKey);
    return {
      id: this.id.toString('base64url'),
      rawId: this.id.toString('base64url'),
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: client.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
      },
    };
  }
}
