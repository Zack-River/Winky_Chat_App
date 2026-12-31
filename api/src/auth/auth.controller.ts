import { Controller, Get, HttpCode, Ip, Param, Post, Req, Res } from '@nestjs/common';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checked, Input } from '../common/input.js';
import { DatabaseService } from '../database/database.service.js';
import { Member, Public, Section } from './access.js';
import { type Actor, Me } from './actor.js';
import { AuthService } from './auth.service.js';
import { displayName, newPassword, password, secretCode, username } from './fields.js';
import { PasskeyService } from './passkey.service.js';
import { SessionService } from './session.service.js';

const Join = z.object({ username, name: displayName, password: newPassword, language: z.enum(['ar', 'en']) });
const SignIn = z.object({ username: z.string().trim().toLowerCase().max(254), password });
const SecondStep = z.object({ ticket: z.string().max(100), code: z.string().trim().min(6).max(20) });
const PasskeyProof = z.object({ ticket: z.string().max(100), response: z.looseObject({ id: z.string().max(1500) }) });
const Forgot = z.object({ who: z.string().trim().toLowerCase().min(3).max(254) });
const Reset = z.object({ code: secretCode, password: newPassword });

type Reply = FastifyReply;

@Section('Sign-in')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passkeys: PasskeyService,
    private readonly sessions: SessionService,
    private readonly database: DatabaseService,
  ) {}

  @Public('Says whether a username is free')
  @Get('username/:name')
  isFree(@Param('name') name: string, @Ip() ip: string) {
    return this.auth.isFree(checked(z.object({ username }), { username: name }).username, ip);
  }

  @Public('Makes an account and signs this device in')
  @Post('join')
  @HttpCode(204)
  join(
    @Input(Join) input: z.infer<typeof Join>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: Reply,
  ) {
    return this.auth.join({ request, reply }, input);
  }

  @Public('Signs this device in')
  @Post('sign-in')
  @HttpCode(200)
  signIn(
    @Input(SignIn) input: z.infer<typeof SignIn>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: Reply,
  ) {
    return this.auth.signIn({ request, reply }, input.username, input.password);
  }

  @Public('Finishes sign-in with a code from the app, or a backup code')
  @Post('second-step')
  @HttpCode(204)
  secondStep(
    @Input(SecondStep) input: z.infer<typeof SecondStep>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: Reply,
  ) {
    return this.auth.secondStep({ request, reply }, input.ticket, input.code);
  }

  @Public('Starts signing in with a passkey')
  @Post('passkey/start')
  @HttpCode(200)
  startPasskey(@Ip() ip: string) {
    return this.passkeys.startSignIn(ip);
  }

  @Public('Signs this device in with a passkey')
  @Post('passkey')
  @HttpCode(204)
  passkey(
    @Input(PasskeyProof) input: z.infer<typeof PasskeyProof>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: Reply,
  ) {
    const response = input.response as unknown as AuthenticationResponseJSON;
    return this.auth.withPasskey({ request, reply }, input.ticket, response);
  }

  @Public('Sends an email with a link to choose a new password')
  @Post('forgot')
  @HttpCode(204)
  forgot(@Input(Forgot) input: z.infer<typeof Forgot>, @Ip() ip: string) {
    return this.auth.forgot(input.who, ip);
  }

  @Public('Chooses a new password with the code from the email')
  @Post('reset')
  @HttpCode(204)
  reset(@Input(Reset) input: z.infer<typeof Reset>, @Ip() ip: string) {
    return this.auth.reset(input.code, input.password, ip);
  }

  @Member('Signs this device out')
  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Me() me: Actor, @Res({ passthrough: true }) reply: Reply): Promise<void> {
    this.sessions.signedOut(await this.database.write((tx) => this.sessions.end(tx, me.id, { only: me.deviceId })));
    this.sessions.forget(reply);
  }
}
