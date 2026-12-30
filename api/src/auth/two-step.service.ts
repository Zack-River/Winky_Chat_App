import { Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { Problem } from '../common/problem.js';
import { base32, codeAt, digestBytes, seal, stepAt, unseal } from '../common/secret.js';
import { AppConfig } from '../config.js';
import { DatabaseService } from '../database/database.service.js';
import type { Actor } from './actor.js';
import { AuditService } from './audit.service.js';

const backupHash = (userId: number, code: string) =>
  digestBytes(`${userId}:${code.toUpperCase().replace(/[^A-Z2-7]/g, '')}`);

@Injectable()
export class TwoStepService {
  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async isOn(userId: number): Promise<boolean> {
    return (await this.database.twoStep.count({ where: { userId, confirmedAt: { not: null } } })) > 0;
  }

  async start(me: Actor) {
    if (await this.isOn(me.id)) throw new Problem('already_on', 409);
    const secret = randomBytes(20);
    const secretSealed = Buffer.from(seal(secret.toString('base64'), this.config.key));
    await this.database.twoStep.upsert({
      where: { userId: me.id },
      create: { userId: me.id, secretSealed },
      update: { secretSealed, lastStep: null },
    });
    const link = `otpauth://totp/${encodeURIComponent(`Winky:${me.username}`)}?secret=${base32(secret)}&issuer=Winky`;
    return { secret: base32(secret), picture: await QRCode.toDataURL(link, { margin: 1 }) };
  }

  /** Turns it on, and gives the backup codes this one time. */
  async confirm(me: Actor, code: string): Promise<{ backupCodes: string[] }> {
    if (await this.isOn(me.id)) throw new Problem('already_on', 409);
    if (!(await this.isAppCodeRight(me.id, code))) throw new Problem('check_fields', 422, { code: 'wrong' });
    const backupCodes = Array.from({ length: 8 }, () =>
      base32(randomBytes(8))
        .slice(0, 12)
        .replace(/(.{4})(?=.)/g, '$1-'),
    );
    await this.database.write(async (tx) => {
      await tx.twoStep.update({ where: { userId: me.id }, data: { confirmedAt: new Date() } });
      await tx.oneTimeCode.deleteMany({ where: { userId: me.id, purpose: 'TWO_STEP_BACKUP' } });
      await tx.oneTimeCode.createMany({
        data: backupCodes.map((one) => ({
          userId: me.id,
          purpose: 'TWO_STEP_BACKUP',
          codeHash: backupHash(me.id, one),
        })),
      });
      await this.audit.record(tx, 'two_step_on', me.id);
    });
    return { backupCodes };
  }

  async stop(me: Actor): Promise<void> {
    await this.database.write(async (tx) => {
      await tx.twoStep.deleteMany({ where: { userId: me.id } });
      await tx.oneTimeCode.deleteMany({ where: { userId: me.id, purpose: 'TWO_STEP_BACKUP' } });
      await this.audit.record(tx, 'two_step_off', me.id);
    });
  }

  /** A code from the app, or one of the backup codes. Each works once. */
  async isRight(userId: number, code: string): Promise<boolean> {
    if (/^\d{6}$/.test(code)) return this.isAppCodeRight(userId, code);
    const { count } = await this.database.oneTimeCode.updateMany({
      where: { userId, purpose: 'TWO_STEP_BACKUP', codeHash: backupHash(userId, code), usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  }

  /** Accepts the step before and after, for a phone clock that is a little off. */
  private async isAppCodeRight(userId: number, code: string): Promise<boolean> {
    const row = await this.database.twoStep.findUnique({ where: { userId } });
    if (!row) return false;
    const secret = Buffer.from(unseal(Buffer.from(row.secretSealed).toString(), this.config.key), 'base64');
    for (const step of [stepAt(), stepAt() - 1, stepAt() + 1]) {
      if (!timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) continue;
      const { count } = await this.database.twoStep.updateMany({
        where: { userId, OR: [{ lastStep: null }, { lastStep: { lt: step } }] },
        data: { lastStep: step },
      });
      return count === 1;
    }
    return false;
  }
}
