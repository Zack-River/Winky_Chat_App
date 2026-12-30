import { z } from 'zod';

const base64 = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/);

/**
 * What a device sends instead of a text. The server cannot open it, but it can refuse anything
 * that is not locked, so a mistake in the app can never store a readable message.
 */
export const Locked = z.strictObject({
  algorithm: z.literal('m.megolm.v1.aes-sha2'),
  ciphertext: base64(60_000).min(60),
  sender_key: base64(64),
  session_id: base64(80),
  device_id: z.string().regex(/^D\d+$/),
});
export type Locked = z.infer<typeof Locked>;
