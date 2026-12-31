import { Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Id, id, Input } from '../common/input.js';
import { LaterService } from './later.service.js';
import { Locked } from './locked.js';

const Written = z.object({ keyRound: id, body: Locked, sendAt: z.coerce.date() });
/** `instead` is the ciphertext this one replaces. A device that only locks again names it. */
const Changed = Written.extend({ instead: Locked.shape.ciphertext.optional() });
const NewLater = Written.extend({ clientId: z.uuid() });

@Section('Messages sent later')
@Controller()
export class LaterController {
  constructor(private readonly later: LaterService) {}

  @Member('My messages that wait for their time')
  @Get('me/later')
  list(@Me() me: Actor) {
    return this.later.list(me);
  }

  @Member('Keeps a locked message, and sends it at its time')
  @Post('chats/:id/later')
  @HttpCode(200)
  add(@Id() chatId: number, @Input(NewLater) input: z.infer<typeof NewLater>, @Me() me: Actor) {
    return this.later.add(me, chatId, input);
  }

  @Member('Changes the words or the time, or locks the message again')
  @Put('me/later/:id')
  change(@Id() laterId: number, @Input(Changed) input: z.infer<typeof Changed>, @Me() me: Actor) {
    return this.later.change(me, laterId, input);
  }

  @Member('Takes back a message before its time')
  @Delete('me/later/:id')
  @HttpCode(204)
  cancel(@Id() laterId: number, @Me() me: Actor) {
    return this.later.cancel(me, laterId);
  }
}
