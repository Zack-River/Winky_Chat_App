import { Controller, Delete, Get, HttpCode, Patch, Post, Res } from '@nestjs/common';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { displayName, email, newPassword, password, secretCode } from '../auth/fields.js';
import { PasskeyService } from '../auth/passkey.service.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { Id, Input, optionalText, text } from '../common/input.js';
import { PresenceService } from '../live/presence.service.js';
import { AccountService } from './account.service.js';

const audience = z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']);
const Changes = z
  .object({
    displayName,
    about: optionalText(160),
    language: z.enum(['ar', 'en']),
    seeLastSeen: audience,
    seePhoto: audience,
    addToGroups: audience,
    readReceipts: z.boolean(),
    wordsToEmoji: z.boolean(),
  })
  .partial();
const Password = z.object({ password, next: newPassword });
const Confirmed = z.object({ password });
const Email = z.object({ password, email });
const EmailCode = z.object({ email, code: secretCode });
const AppCode = z.object({ code: z.string().regex(/^\d{6}$/) });
const NewPasskey = z.object({ name: text(60), response: z.looseObject({ id: z.string().max(1500) }) });

@Section('My account')
@Controller('me')
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly twoStep: TwoStepService,
    private readonly passkeys: PasskeyService,
    private readonly presence: PresenceService,
  ) {}

  @Member('My account and its settings')
  @Get()
  read(@Me() me: Actor) {
    return this.account.read(me);
  }

  @Member('Changes my name, language or privacy')
  @Patch()
  async change(@Input(Changes) input: z.infer<typeof Changes>, @Me() me: Actor) {
    const account = await this.account.change(me, input);
    if (input.seeLastSeen) await this.presence.checkWatchers(me.id);
    return account;
  }

  @Member('Deletes my account')
  @Post('delete')
  @HttpCode(204)
  remove(
    @Input(Confirmed) input: z.infer<typeof Confirmed>,
    @Me() me: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.account.remove(me, input.password, reply);
  }

  @Member('Changes my password, and signs my other devices out')
  @Post('password')
  @HttpCode(204)
  password(@Input(Password) input: z.infer<typeof Password>, @Me() me: Actor) {
    return this.account.changePassword(me, input.password, input.next);
  }

  @Member('Sends a link to a new email address')
  @Post('email')
  @HttpCode(204)
  async email(@Input(Email) input: z.infer<typeof Email>, @Me() me: Actor) {
    const { language } = await this.account.read(me);
    return this.account.changeEmail(me, input.password, input.email, language);
  }

  @Member('Confirms the new email address')
  @Post('email/confirm')
  @HttpCode(204)
  confirmEmail(@Input(EmailCode) input: z.infer<typeof EmailCode>, @Me() me: Actor) {
    return this.account.confirmEmail(me, input.email, input.code);
  }

  @Member('Starts two-step sign-in and gives the picture to scan')
  @Post('two-step')
  async startTwoStep(@Input(Confirmed) input: z.infer<typeof Confirmed>, @Me() me: Actor) {
    await this.account.confirm(me, input.password);
    return this.twoStep.start(me);
  }

  @Member('Turns two-step sign-in on, and gives the backup codes once')
  @Post('two-step/confirm')
  confirmTwoStep(@Input(AppCode) input: z.infer<typeof AppCode>, @Me() me: Actor) {
    return this.twoStep.confirm(me, input.code);
  }

  @Member('Turns two-step sign-in off')
  @Post('two-step/stop')
  @HttpCode(204)
  async stopTwoStep(@Input(Confirmed) input: z.infer<typeof Confirmed>, @Me() me: Actor) {
    await this.account.confirm(me, input.password);
    return this.twoStep.stop(me);
  }

  @Member('My passkeys')
  @Get('passkeys')
  listPasskeys(@Me() me: Actor) {
    return this.passkeys.list(me);
  }

  @Member('Starts adding a passkey')
  @Post('passkeys/start')
  @HttpCode(200)
  async startPasskey(@Input(Confirmed) input: z.infer<typeof Confirmed>, @Me() me: Actor) {
    await this.account.confirm(me, input.password);
    return this.passkeys.startAdding(me);
  }

  @Member('Adds a passkey')
  @Post('passkeys')
  addPasskey(@Input(NewPasskey) input: z.infer<typeof NewPasskey>, @Me() me: Actor) {
    return this.passkeys.add(me, input.name, input.response as unknown as RegistrationResponseJSON);
  }

  @Member('Removes a passkey')
  @Delete('passkeys/:id')
  @HttpCode(204)
  removePasskey(@Id() id: number, @Me() me: Actor) {
    return this.passkeys.remove(me, id);
  }

  @Member('My signed-in devices')
  @Get('devices')
  devices(@Me() me: Actor) {
    return this.account.devices(me);
  }

  @Member('Signs one of my devices out')
  @Delete('devices/:id')
  @HttpCode(204)
  signOut(@Id() id: number, @Me() me: Actor) {
    return this.account.signOut(me, id);
  }

  @Member('Signs all my other devices out')
  @Delete('devices')
  @HttpCode(204)
  signOutOthers(@Me() me: Actor) {
    return this.account.signOut(me);
  }
}
