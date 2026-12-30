import { Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { username } from '../auth/fields.js';
import { checked, Id, id, Input, optionalText } from '../common/input.js';
import { PeopleService } from './people.service.js';

const Contact = z.object({ ownName: optionalText(60), isFavourite: z.boolean() }).partial();
const Link = z.object({ code: z.string().min(20).max(60) });
const Report = z.object({
  userId: id,
  reason: z.enum(['SPAM', 'ABUSE', 'FAKE_PERSON', 'OTHER']),
  /** Only what the person who reports chooses to show. */
  shownText: optionalText(4000),
});

@Section('People')
@Controller()
export class PeopleController {
  constructor(private readonly people: PeopleService) {}

  @Member('Finds a person by their whole username')
  @Get('people/:username')
  find(@Param('username') name: string, @Me() me: Actor) {
    return this.people.find(me, checked(z.object({ username }), { username: name }).username);
  }

  @Member('My contacts')
  @Get('contacts')
  contacts(@Me() me: Actor) {
    return this.people.contacts(me);
  }

  @Member('Adds a contact, or changes my name for them')
  @Put('contacts/:id')
  @HttpCode(204)
  keep(@Id() contactId: number, @Input(Contact) input: z.infer<typeof Contact>, @Me() me: Actor) {
    return this.people.keep(me, contactId, input);
  }

  @Member('Removes a contact')
  @Delete('contacts/:id')
  @HttpCode(204)
  drop(@Id() contactId: number, @Me() me: Actor) {
    return this.people.drop(me, contactId);
  }

  @Member('People I blocked')
  @Get('blocks')
  blocked(@Me() me: Actor) {
    return this.people.blocked(me);
  }

  @Member('Blocks a person')
  @Put('blocks/:id')
  @HttpCode(204)
  block(@Id() blockedId: number, @Me() me: Actor) {
    return this.people.block(me, blockedId);
  }

  @Member('Unblocks a person')
  @Delete('blocks/:id')
  @HttpCode(204)
  unblock(@Id() blockedId: number, @Me() me: Actor) {
    return this.people.unblock(me, blockedId);
  }

  @Member('Makes my "add me" link, and ends the one before')
  @Post('me/link')
  newLink(@Me() me: Actor) {
    return this.people.newLink(me);
  }

  @Member('Adds the person whose link this is')
  @Post('links')
  @HttpCode(200)
  openLink(@Input(Link) input: z.infer<typeof Link>, @Me() me: Actor) {
    return this.people.openLink(me, input.code);
  }

  @Member('Reports a person')
  @Post('reports')
  @HttpCode(204)
  report(@Input(Report) input: z.infer<typeof Report>, @Me() me: Actor) {
    return this.people.report(me, input);
  }
}
