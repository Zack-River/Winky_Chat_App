import { Injectable } from '@nestjs/common';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Problem } from '../common/problem.js';
import { checkPassword, digest, digestBytes, hashPassword, randomToken } from '../common/secret.js';
import { AppConfig } from '../config.js';
import { DatabaseService, type Tx } from '../database/database.service.js';
import { RedisService } from '../database/redis.service.js';
import { MailService } from '../mail/mail.service.js';
import { AuditService } from './audit.service.js';
import { Limits } from './limits.js';
import { PasskeyService } from './passkey.service.js';
import { SessionService } from './session.service.js';
import { TwoStepService } from './two-step.service.js';

/** Names that could pretend to speak for the app. */
const reserved = new Set(['winky', 'admin', 'administrator', 'support', 'help', 'security', 'system', 'moderator']);

export interface Joining {
  username: string;
  name: string;
  password: string;
  language: 'ar' | 'en';
}

interface Exchange {
  request: FastifyRequest;
  reply: FastifyReply;
}

export function refuseWeakPassword(password: string, username: string, field: string): void {
  if (password.toLowerCase().includes(username)) throw new Problem('check_fields', 422, { [field]: 'has_your_name' });
  if (new Set(password).size < 5) throw new Problem('check_fields', 422, { [field]: 'too_simple' });
}

@Injectable()
export class AuthService {
  constructor(
    private readonly config: AppConfig,
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly sessions: SessionService,
    private readonly twoStep: TwoStepService,
    private readonly passkeys: PasskeyService,
    private readonly limits: Limits,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async isFree(username: string, ip: string): Promise<{ free: boolean }> {
    await this.limits.use('lookup', ip);
    return { free: !reserved.has(username) && !(await this.database.user.count({ where: { username } })) };
  }

  async join(exchange: Exchange, input: Joining): Promise<void> {
    const { ip } = exchange.request;
    refuseWeakPassword(input.password, input.username, 'password');
    if (reserved.has(input.username)) throw new Problem('check_fields', 422, { username: 'taken' });
    await this.limits.use('join', ip);
    const passwordHash = await hashPassword(input.password);
    await this.database
      .write(async (tx) => {
        const { id } = await tx.user.create({
          data: { username: input.username, displayName: input.name, language: input.language, passwordHash },
        });
        await this.audit.record(tx, 'joined', id);
        await this.sessions.open(tx, exchange.request, exchange.reply, id);
      })
      .catch((error: { code?: string }) => {
        throw error.code === 'P2002' ? new Problem('check_fields', 422, { username: 'taken' }) : error;
      });
  }

  /** Opens a session, or asks for the second step. */
  async signIn(exchange: Exchange, username: string, password: string) {
    const { ip } = exchange.request;
    const here = `${username}:${ip}`;
    await Promise.all([
      this.limits.use('signInHere', here),
      this.limits.use('signInName', username),
      this.limits.use('signInFrom', ip),
    ]);
    const user = await this.database.user.findUnique({ where: { username } });
    const right = await checkPassword(password, user?.passwordHash ?? undefined);
    if (!right || !user) throw new Problem('wrong_sign_in', 401);
    await this.limits.forgive('signInHere', here);

    if (await this.twoStep.isOn(user.id)) {
      const ticket = randomToken();
      await this.redis.set(`two-step:${digest(ticket)}`, user.id, 'EX', 300);
      return { twoStep: true as const, ticket };
    }
    await this.enter(exchange, user.id);
    return { twoStep: false as const };
  }

  async secondStep(exchange: Exchange, ticket: string, code: string): Promise<void> {
    const key = `two-step:${digest(ticket)}`;
    const id = Number(await this.redis.get(key));
    if (!id) throw new Problem('start_again', 401);
    await this.limits.use('secondStep', id);
    if (!(await this.twoStep.isRight(id, code))) throw new Problem('wrong_code', 401);
    await Promise.all([this.redis.del(key), this.limits.forgive('secondStep', id)]);
    await this.enter(exchange, id);
  }

  async withPasskey(exchange: Exchange, ticket: string, response: AuthenticationResponseJSON): Promise<void> {
    await this.limits.use('signInFrom', exchange.request.ip);
    await this.enter(exchange, await this.passkeys.whose(ticket, response));
  }

  /** Answers the same whether the person exists or not, so nobody can find out who is here. */
  async forgot(who: string, ip: string): Promise<void> {
    if (!this.mail.isOn) throw new Problem('email_not_set_up', 409);
    await this.limits.use('forgot', ip);
    const user = await this.database.user.findFirst({
      where: { [who.includes('@') ? 'email' : 'username']: who, emailConfirmedAt: { not: null }, deletedAt: null },
    });
    if (!user?.email) return;
    const code = randomToken();
    await this.database.write(async (tx) => {
      await tx.oneTimeCode.deleteMany({ where: { userId: user.id, purpose: 'RESET_PASSWORD' } });
      const expiresAt = new Date(Date.now() + 30 * 60_000);
      await tx.oneTimeCode.create({
        data: { userId: user.id, purpose: 'RESET_PASSWORD', codeHash: digestBytes(code), expiresAt },
      });
    });
    // The code stays behind the #, so it never reaches a server's log.
    this.mail.later(user.email, 'reset', user.language, `${this.config.publicUrl.origin}/reset#${code}`);
  }

  /** Signs every device out, because whoever knew the old password may be on one. */
  async reset(code: string, password: string, ip: string): Promise<void> {
    await this.limits.use('code', ip);
    const row = await this.database.oneTimeCode.findUnique({
      where: { codeHash: digestBytes(code), purpose: 'RESET_PASSWORD', usedAt: null, expiresAt: { gt: new Date() } },
      include: { user: true },
    });
    if (!row) throw new Problem('link_ended', 410);
    refuseWeakPassword(password, row.user.username, 'password');
    const passwordHash = await hashPassword(password);
    const ended = await this.database.write(async (tx) => {
      const { count } = await tx.oneTimeCode.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (!count) throw new Problem('link_ended', 410);
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
      await this.audit.record(tx, 'password_reset', row.userId);
      return this.sessions.end(tx, row.userId);
    });
    this.sessions.onSignedOut(ended);
  }

  /** The name of a suspended or deleted account is right, but it opens nothing. */
  private async enter({ request, reply }: Exchange, userId: number): Promise<void> {
    await this.database.write(async (tx: Tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.deletedAt) throw new Problem('wrong_sign_in', 401);
      if (user.suspendedAt) throw new Problem('suspended', 403, undefined, { reason: user.suspendedReason });
      await this.sessions.open(tx, request, reply, userId);
    });
  }
}
