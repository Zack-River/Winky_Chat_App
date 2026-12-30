import { Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { password } from '../auth/fields.js';
import { Filters, id, Input } from '../common/input.js';
import { BackupService } from './backup.service.js';
import { KeysService } from './keys.service.js';

/** The library decides what is inside. Here only the size and the outer shape are checked. */
const small = (max: number) =>
  z.record(z.string().max(100), z.any()).refine((value) => JSON.stringify(value).length <= max, 'too_big');
const Upload = z.object({
  device_keys: small(8000).nullish(),
  one_time_keys: small(60_000).optional(),
  fallback_keys: small(4000).optional(),
});
const Query = z.object({ users: z.array(z.string().max(40)).max(1000) });
const Claim = z.object({
  one_time_keys: z.record(z.string().max(40), z.record(z.string().max(20), z.string().max(40))),
});
const Identity = z.object({
  master_key: small(4000),
  self_signing_key: small(4000),
  user_signing_key: small(4000),
  password: password.optional(),
});
const Mail = z.object({
  id: z.string().min(1).max(80),
  type: z.string().regex(/^m\.[a-z0-9_.]{1,50}$/),
  messages: z.record(z.string().max(40), z.record(z.string().max(20), small(40_000))),
});
const Taken = z.object({ taken: z.coerce.number().int().min(0).default(0) });
const Backup = z.object({
  authData: small(2000),
  secretsLocked: z
    .string()
    .max(8000)
    .regex(/^[A-Za-z0-9+/=]+$/),
});
const BackupKeys = z.object({
  version: id,
  rooms: z.record(
    z.string().max(40),
    z.object({
      sessions: z.record(
        z.string().max(80),
        z.object({
          first_message_index: z.number().int().min(0),
          forwarded_count: z.number().int().min(0),
          is_verified: z.boolean(),
          session_data: z.strictObject({
            ephemeral: z.string().max(100),
            ciphertext: z.string().max(4000),
            mac: z.string().max(100),
          }),
        }),
      ),
    }),
  ),
});
const After = z.object({ after: z.coerce.number().int().min(0).default(0) });

@Section('Keys')
@Controller('keys')
export class KeysController {
  constructor(
    private readonly keys: KeysService,
    private readonly backup: BackupService,
  ) {}

  @Member("Publishes this device's public keys")
  @Post()
  @HttpCode(200)
  upload(@Input(Upload) input: z.infer<typeof Upload>, @Me() me: Actor) {
    return this.keys.upload(me, input);
  }

  @Member('Public keys of people I share a chat with')
  @Post('query')
  @HttpCode(200)
  query(@Input(Query) input: z.infer<typeof Query>, @Me() me: Actor) {
    return this.keys.query(me, input.users);
  }

  @Member('Takes a one-time key of each device, to start talking to it')
  @Post('claim')
  @HttpCode(200)
  claim(@Input(Claim) input: z.infer<typeof Claim>, @Me() me: Actor) {
    return this.keys.claim(me, input.one_time_keys);
  }

  @Member('Publishes the keys that vouch for my devices')
  @Post('identity')
  @HttpCode(204)
  identify(@Input(Identity) { password: typed, ...keys }: z.infer<typeof Identity>, @Me() me: Actor) {
    return this.keys.identify(me, keys, typed);
  }

  @Member('Vouches for one of my devices')
  @Post('signatures')
  @HttpCode(204)
  sign(@Input(small(60_000)) input: Record<string, unknown>, @Me() me: Actor) {
    return this.keys.sign(me, input);
  }

  @Member('Sends locked keys to single devices')
  @Post('mail')
  @HttpCode(204)
  post(@Input(Mail) input: z.infer<typeof Mail>, @Me() me: Actor) {
    return this.keys.post(me, input);
  }

  @Member('Locked keys that wait for this device. "taken" removes those it has')
  @Get('mail')
  mail(@Filters(Taken) { taken }: z.infer<typeof Taken>, @Me() me: Actor) {
    return this.keys.mail(me, taken);
  }

  @Member('My locked copy of keys')
  @Get('backup')
  readBackup(@Me() me: Actor) {
    return this.backup.read(me);
  }

  @Member('Starts a new locked copy, and ends the one before')
  @Put('backup')
  startBackup(@Input(Backup) input: z.infer<typeof Backup>, @Me() me: Actor) {
    return this.backup.start(me, input);
  }

  @Member('Adds chat keys to my locked copy')
  @Post('backup/keys')
  @HttpCode(200)
  addToBackup(@Input(BackupKeys) input: z.infer<typeof BackupKeys>, @Me() me: Actor) {
    return this.backup.add(me, input.version, input.rooms);
  }

  @Member('The chat keys in my locked copy')
  @Get('backup/keys')
  backupKeys(@Filters(After) { after }: z.infer<typeof After>, @Me() me: Actor) {
    return this.backup.keys(me, after);
  }
}
