import { Injectable } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Actor } from '../auth/actor.js';
import { AuditService } from '../auth/audit.service.js';
import { refuseWeakPassword } from '../auth/auth.service.js';
import { Limits } from '../auth/limits.js';
import { SessionService } from '../auth/session.service.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { notFound, Problem } from '../common/problem.js';
import { checkPassword, digestBytes, hashPassword, randomToken } from '../common/secret.js';
import { AppConfig } from '../config.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';

@Injectable()
export class AccountService {
  /** Hears when an account is deleted, inside the same transaction, so each feature tidies its own part. */
  readonly onDelete: ((tx: Tx, userId: number) => Promise<unknown>)[] = [];

  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
    private readonly twoStep: TwoStepService,
    private readonly limits: Limits,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async read(me: Actor) {
    const user = await this.database.user.findUniqueOrThrow({
      where: { id: me.id },
      select: {
        id: true,
        username: true,
        displayName: true,
        about: true,
        photoPath: true,
        email: true,
        emailConfirmedAt: true,
        role: true,
        language: true,
        seeLastSeen: true,
        seePhoto: true,
        addToGroups: true,
        readReceipts: true,
        wordsToEmoji: true,
      },
    });
    const { emailConfirmedAt, photoPath, ...rest } = user;
    return {
      ...rest,
      photo: photoPath && photoPath.slice(-12),
      deviceId: me.deviceId,
      isEmailConfirmed: emailConfirmedAt !== null,
      hasTwoStep: await this.twoStep.isOn(me.id),
      canEmail: this.mail.isOn,
    };
  }

  async change(me: Actor, data: Prisma.UserUpdateInput) {
    await this.database.user.update({ where: { id: me.id }, data });
    return this.read(me);
  }

  /** Asked again before anything that could lock the owner out. */
  async confirm(me: Actor, password: string): Promise<void> {
    await this.limits.use('confirm', me.id);
    const { passwordHash } = await this.database.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await checkPassword(password, passwordHash ?? undefined))) {
      throw new Problem('check_fields', 422, { password: 'wrong' });
    }
    await this.limits.forgive('confirm', me.id);
  }

  async changePassword(me: Actor, password: string, next: string): Promise<void> {
    await this.confirm(me, password);
    if (password === next) throw new Problem('check_fields', 422, { next: 'same_as_before' });
    refuseWeakPassword(next, me.username, 'next');
    const passwordHash = await hashPassword(next);
    const ended = await this.database.write(async (tx) => {
      await tx.user.update({ where: { id: me.id }, data: { passwordHash } });
      await this.audit.record(tx, 'password_changed', me.id);
      return this.sessions.end(tx, me.id, { except: me.deviceId });
    });
    this.sessions.onSignedOut(ended);
  }

  /** Kept aside until the link in the email is opened, so nobody can claim an address that is not theirs. */
  async changeEmail(me: Actor, password: string, email: string, language: string): Promise<void> {
    if (!this.mail.isOn) throw new Problem('email_not_set_up', 409);
    await this.confirm(me, password);
    await this.limits.use('forgot', `email:${me.id}`);
    const code = randomToken();
    await this.database.write(async (tx) => {
      await tx.oneTimeCode.deleteMany({ where: { userId: me.id, purpose: 'CONFIRM_EMAIL' } });
      const expiresAt = new Date(Date.now() + 86_400_000);
      await tx.oneTimeCode.create({
        data: { userId: me.id, purpose: 'CONFIRM_EMAIL', codeHash: digestBytes(`${email}:${code}`), expiresAt },
      });
    });
    const link = `${this.config.publicUrl.origin}/confirm#${encodeURIComponent(email)}:${code}`;
    this.mail.later(email, 'confirm', language, link);
  }

  async confirmEmail(me: Actor, email: string, code: string): Promise<void> {
    await this.limits.use('code', me.ip);
    await this.database
      .write(async (tx) => {
        const { count } = await tx.oneTimeCode.updateMany({
          where: {
            userId: me.id,
            purpose: 'CONFIRM_EMAIL',
            codeHash: digestBytes(`${email}:${code}`),
            usedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { usedAt: new Date() },
        });
        if (!count) throw new Problem('link_ended', 410);
        await tx.user.update({ where: { id: me.id }, data: { email, emailConfirmedAt: new Date() } });
        await this.audit.record(tx, 'email_changed', me.id);
      })
      .catch((error: { code?: string }) => {
        throw error.code === 'P2002' ? new Problem('email_taken', 409) : error;
      });
  }

  async devices(me: Actor) {
    const devices = await this.database.device.findMany({
      where: { userId: me.id, signedOutAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, name: true, lastSeenAt: true, createdAt: true },
      orderBy: { lastSeenAt: 'desc' },
    });
    return devices.map((device) => ({ ...device, isThis: device.id === me.deviceId }));
  }

  /** Without an id, every device but this one. */
  async signOut(me: Actor, id?: number): Promise<void> {
    const ended = await this.database.write(async (tx) => {
      const ids = await this.sessions.end(tx, me.id, id ? { only: id } : { except: me.deviceId });
      if (id && !ids.length) throw notFound();
      if (ids.length) await this.audit.record(tx, 'device_signed_out', me.id, me.id, { devices: ids });
      return ids;
    });
    this.sessions.onSignedOut(ended);
  }

  /** The row stays, emptied, so that old chats keep a sender. The username is free again. */
  async remove(me: Actor, password: string, reply: FastifyReply): Promise<void> {
    await this.confirm(me, password);
    const ended = await this.database.write(async (tx) => {
      const devices = await this.sessions.end(tx, me.id);
      for (const tidy of this.onDelete) await tidy(tx, me.id);
      const userId = me.id;
      await tx.passkey.deleteMany({ where: { userId } });
      await tx.twoStep.deleteMany({ where: { userId } });
      await tx.oneTimeCode.deleteMany({ where: { userId } });
      await tx.identity.deleteMany({ where: { userId } });
      await tx.keyBackup.deleteMany({ where: { userId } });
      await tx.contact.deleteMany({ where: { OR: [{ userId }, { contactId: userId }] } });
      await tx.block.deleteMany({ where: { OR: [{ userId }, { blockedId: userId }] } });
      await tx.invite.deleteMany({ where: { createdById: userId, chatId: null } });
      await tx.user.update({
        where: { id: userId },
        data: {
          username: `deleted_${userId}`,
          displayName: 'Deleted account',
          about: null,
          photoPath: null,
          email: null,
          emailConfirmedAt: null,
          passwordHash: null,
          lastSeenAt: null,
          deletedAt: new Date(),
        },
      });
      await this.audit.record(tx, 'account_deleted', userId);
      return devices;
    });
    this.sessions.onSignedOut(ended);
    this.sessions.forget(reply);
  }
}
