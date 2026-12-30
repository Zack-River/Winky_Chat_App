/** The recovery key is 32 random bytes. People see it as 56 letters and digits, with a check at the end. */
const letters = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789'; // no I, L, O or U, which are easy to misread
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (one) => one.charCodeAt(0));
const base64Of = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

const sum = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 3);

export async function writeRecoveryKey(secret: string): Promise<string> {
  const key = bytesOf(secret);
  const all = [...key, ...(await sum(key))];
  const bits = all.map((byte) => byte.toString(2).padStart(8, '0')).join('');
  const text = bits
    .match(/.{5}/g)!
    .map((five) => letters[parseInt(five, 2)])
    .join('');
  return text.match(/.{4}/g)!.join(' ');
}

/** Null when a letter is wrong or missing, before anything is asked from the server. */
export async function readRecoveryKey(typed: string): Promise<string | null> {
  const clean = typed
    .toUpperCase()
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 56 || [...clean].some((one) => !letters.includes(one))) return null;
  const bits = [...clean].map((one) => letters.indexOf(one).toString(2).padStart(5, '0')).join('');
  const all = Uint8Array.from(bits.match(/.{8}/g)!, (byte) => parseInt(byte, 2));
  const key = all.slice(0, 32);
  return (await sum(key)).every((byte, at) => byte === all[32 + at]) ? base64Of(key) : null;
}

/** AES-GCM with a key made from the recovery key by HKDF, both from the browser itself. */
async function vault(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', bytesOf(secret), 'HKDF', false, ['deriveKey']);
  const info = new TextEncoder().encode('winky identity 1');
  const from = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info };
  return crypto.subtle.deriveKey(from, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function lockSecrets(secret: string, values: string[]): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(values));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await vault(secret), data));
  return base64Of(new Uint8Array([...iv, ...locked]));
}

export async function unlockSecrets(secret: string, locked: string): Promise<string[] | null> {
  const bytes = bytesOf(locked);
  const how = { name: 'AES-GCM', iv: bytes.slice(0, 12) };
  return crypto.subtle.decrypt(how, await vault(secret), bytes.slice(12)).then(
    (data) => JSON.parse(new TextDecoder().decode(data)) as string[],
    () => null,
  );
}
