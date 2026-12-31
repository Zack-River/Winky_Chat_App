import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Public, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Locked } from '../chats/locked.js';
import { Id, id, Input } from '../common/input.js';
import { CallServer } from './call-server.js';
import { CallsService } from './calls.service.js';

const Start = z.object({ id: z.uuid(), withVideo: z.boolean(), keyRound: id, key: Locked });
const NewKey = z.object({ number: id, keyRound: id, key: Locked });
const CallId = () => Param('id', ParseUUIDPipe);

@Section('Calls')
@Controller()
export class CallsController {
  constructor(
    private readonly calls: CallsService,
    private readonly server: CallServer,
  ) {}

  @Member('The calls that run now in my chats')
  @Get('calls')
  list(@Me() me: Actor) {
    return this.calls.list(me);
  }

  @Member('Calls the people of a chat, or joins the call that runs there')
  @Post('chats/:id/call')
  @HttpCode(200)
  start(@Id() chatId: number, @Input(Start) input: z.infer<typeof Start>, @Me() me: Actor) {
    return this.calls.start(me, chatId, input);
  }

  @Member('Joins a call with this device')
  @Post('calls/:id/join')
  @HttpCode(200)
  join(@CallId() callId: string, @Me() me: Actor) {
    return this.calls.join(me, callId);
  }

  @Member('Leaves a call')
  @Post('calls/:id/leave')
  @HttpCode(204)
  leave(@CallId() callId: string, @Me() me: Actor) {
    return this.calls.leave(me, callId);
  }

  @Member('Does not take a call')
  @Post('calls/:id/refuse')
  @HttpCode(204)
  refuse(@CallId() callId: string, @Me() me: Actor) {
    return this.calls.refuse(me, callId);
  }

  @Member('Gives a call a new key, after its people changed')
  @Put('calls/:id/key')
  newKey(@CallId() callId: string, @Input(NewKey) input: z.infer<typeof NewKey>, @Me() me: Actor) {
    return this.calls.newKey(me, callId, input);
  }

  @Public('News from the call server, signed by it')
  @Post('calls/news')
  @HttpCode(204)
  async news(@Body() body: unknown, @Headers('authorization') signature?: string) {
    const callId = await this.server.about(typeof body === 'string' ? body : '', signature);
    if (z.uuid().safeParse(callId).success) await this.calls.news(callId!);
  }
}
