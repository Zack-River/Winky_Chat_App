import { Injectable } from '@nestjs/common';
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { Problem } from '../common/problem.js';
import { digest, randomToken } from '../common/secret.js';
import { AppConfig } from '../config.js';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../database/redis.service.js';
import type { Actor } from './actor.js';
import { AuditService } from './audit.service.js';
import { Limits, network } from './limits.js';

const most = 10;

/** Signing in with a fingerprint, a face or a key. The proof belongs to this website, so a copy of it gets nothing. */
@Injectable()
export class PasskeyService {
  private readonly site: { expectedOrigin: string; expectedRPID: string };

  constructor(
    config: AppConfig,
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly limits: Limits,
  ) {
    this.site = { expectedOrigin: config.publicUrl.origin, expectedRPID: config.publicUrl.hostname };
  }

  list(me: Actor) {
    return this.database.passkey.findMany({
      where: { userId: me.id },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
      orderBy: { id: 'asc' },
    });
  }

  async startAdding(me: Actor) {
    const own = await this.database.passkey.findMany({ where: { userId: me.id }, select: { credentialId: true } });
    if (own.length >= most) throw new Problem('too_many', 409);
    const options = await generateRegistrationOptions({
      rpName: 'Winky',
      rpID: this.site.expectedRPID,
      userName: me.username,
      userID: Uint8Array.from(Buffer.from(`winky:${me.id}`)),
      excludeCredentials: own.map(({ credentialId }) => ({ id: Buffer.from(credentialId).toString('base64url') })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await this.redis.set(`passkey:add:${me.deviceId}`, options.challenge, 'EX', 300);
    return options;
  }

  async add(me: Actor, name: string, response: RegistrationResponseJSON): Promise<{ id: number }> {
    const expectedChallenge = await this.redis.getdel(`passkey:add:${me.deviceId}`);
    if (!expectedChallenge) throw new Problem('start_again', 409);
    const proof = await verifyRegistrationResponse({ ...this.site, response, expectedChallenge }).catch(
      () => undefined,
    );
    if (!proof?.verified) throw new Problem('passkey_refused', 422);
    const { id, publicKey, counter } = proof.registrationInfo.credential;
    return this.database.write(async (tx) => {
      await this.audit.record(tx, 'passkey_added', me.id, me.id, { name });
      return tx.passkey.create({
        data: { userId: me.id, name, credentialId: Buffer.from(id, 'base64url'), publicKey, signCount: counter },
        select: { id: true },
      });
    });
  }

  async remove(me: Actor, id: number): Promise<void> {
    await this.database.write(async (tx) => {
      const { name } = await tx.passkey.delete({ where: { id, userId: me.id } });
      await this.audit.record(tx, 'passkey_removed', me.id, me.id, { name });
    });
  }

  async startSignIn(ip: string) {
    await this.limits.use('passkey', network(ip));
    const options = await generateAuthenticationOptions({
      rpID: this.site.expectedRPID,
      userVerification: 'required',
    });
    const ticket = randomToken();
    await this.redis.set(`passkey:in:${digest(ticket)}`, options.challenge, 'EX', 300);
    return { ticket, options };
  }

  /** Whose passkey this is. It already proves two things, the device and the person, so no second step follows. */
  async whose(ticket: string, response: AuthenticationResponseJSON): Promise<number> {
    const refused = new Problem('passkey_refused', 401);
    const expectedChallenge = await this.redis.getdel(`passkey:in:${digest(ticket)}`);
    if (!expectedChallenge) throw new Problem('start_again', 401);
    const credentialId = Buffer.from(response.id, 'base64url');
    const passkey = await this.database.passkey.findUnique({ where: { credentialId } });
    if (!passkey) throw refused;
    const proof = await verifyAuthenticationResponse({
      ...this.site,
      response,
      expectedChallenge,
      credential: { id: response.id, publicKey: passkey.publicKey, counter: Number(passkey.signCount) },
    }).catch(() => undefined);
    if (!proof?.verified) throw refused;
    await this.database.passkey.update({
      where: { id: passkey.id },
      data: { signCount: proof.authenticationInfo.newCounter, lastUsedAt: new Date() },
    });
    return passkey.userId;
  }
}
