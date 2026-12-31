import { Controller, Get } from '@nestjs/common';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { PromisesService } from './promises.service.js';

@Section('Promises')
@Controller()
export class PromisesController {
  constructor(private readonly promises: PromisesService) {}

  @Member('The open promises in my chats, mine and those of others')
  @Get('me/promises')
  list(@Me() me: Actor) {
    return this.promises.list(me);
  }
}
