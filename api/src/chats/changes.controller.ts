import { Controller, Delete, HttpCode, Param, ParseIntPipe, Patch, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Id, id, Input } from '../common/input.js';
import { ChangesService } from './changes.service.js';
import { Locked } from './locked.js';

const Edit = z.object({ keyRound: id, body: Locked });
const Reaction = z.object({ keyRound: id, emoji: Locked.nullable() });
const Votes = z.object({ choices: z.array(z.number().int().min(1).max(12)).max(12) });
const NewPromise = z.object({ dueAt: z.coerce.date() });
const Settled = z.object({ state: z.enum(['OPEN', 'DONE', 'DROPPED']) });
const Num = () => Param('number', ParseIntPipe);

@Section('Messages')
@Controller('chats/:id/messages/:number')
export class ChangesController {
  constructor(private readonly changes: ChangesService) {}

  @Member('Changes what my message says, for an hour')
  @Patch()
  edit(@Id() chatId: number, @Num() number: number, @Input(Edit) input: z.infer<typeof Edit>, @Me() me: Actor) {
    return this.changes.edit(me, chatId, number, input);
  }

  @Member('Deletes a message for everyone')
  @Delete()
  remove(@Id() chatId: number, @Num() number: number, @Me() me: Actor) {
    return this.changes.remove(me, chatId, number);
  }

  @Member('Reacts with a locked emoji, or takes it back')
  @Put('reaction')
  react(
    @Id() chatId: number,
    @Num() number: number,
    @Input(Reaction) input: z.infer<typeof Reaction>,
    @Me() me: Actor,
  ) {
    return this.changes.react(me, chatId, number, input);
  }

  @Member('Votes in a poll')
  @Put('votes')
  vote(@Id() chatId: number, @Num() number: number, @Input(Votes) input: z.infer<typeof Votes>, @Me() me: Actor) {
    return this.changes.vote(me, chatId, number, input.choices);
  }

  @Member('Pins a message for everyone in the chat')
  @Put('pin')
  pin(@Id() chatId: number, @Num() number: number, @Me() me: Actor) {
    return this.changes.pin(me, chatId, number, true);
  }

  @Member('Takes a pin away')
  @Delete('pin')
  unpin(@Id() chatId: number, @Num() number: number, @Me() me: Actor) {
    return this.changes.pin(me, chatId, number, false);
  }

  @Member('Promises to do what a message says by a time, or moves my promise to another time')
  @Put('promise')
  promise(
    @Id() chatId: number,
    @Num() number: number,
    @Input(NewPromise) input: z.infer<typeof NewPromise>,
    @Me() me: Actor,
  ) {
    return this.changes.promise(me, chatId, number, input.dueAt);
  }

  @Member('Says that my promise is done, taken back, or open again')
  @Patch('promise')
  settle(@Id() chatId: number, @Num() number: number, @Input(Settled) input: z.infer<typeof Settled>, @Me() me: Actor) {
    return this.changes.settle(me, chatId, number, input.state);
  }

  @Member('Stars a message, for me only')
  @Put('star')
  @HttpCode(204)
  star(@Id() chatId: number, @Num() number: number, @Me() me: Actor) {
    return this.changes.star(me, chatId, number, true);
  }

  @Member('Takes a star away')
  @Delete('star')
  @HttpCode(204)
  unstar(@Id() chatId: number, @Num() number: number, @Me() me: Actor) {
    return this.changes.star(me, chatId, number, false);
  }
}
