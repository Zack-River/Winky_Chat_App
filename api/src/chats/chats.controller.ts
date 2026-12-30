import { Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Filters, Id, id, Input, queryId } from '../common/input.js';
import { ChatsService } from './chats.service.js';
import { Locked } from './locked.js';
import { MessagesService } from './messages.service.js';
import { SyncService } from './sync.service.js';

const Direct = z.object({ userId: id });
const Arrange = z
  .object({
    mutedUntil: z.coerce.date().nullable(),
    isPinned: z.boolean(),
    isArchived: z.boolean(),
    clear: z.boolean(),
  })
  .partial();
const Marks = z.object({ delivered: id, read: id }).partial();
const Sending = z
  .object({
    clientId: z.uuid(),
    kind: z.enum(['MESSAGE', 'WINK', 'POLL']).default('MESSAGE'),
    keyRound: id,
    body: Locked.nullable().default(null),
    replyTo: id.nullable().default(null),
    files: z.array(z.uuid()).max(20).default([]),
  })
  .refine(({ kind, body }) => (kind !== 'WINK') === (body !== null), { path: ['body'], message: 'must_be_locked' });
const Page = z.object({
  before: queryId.optional(),
  after: z.coerce.number().int().min(0).optional(),
  size: z.coerce.number().int().min(1).max(200).default(50),
});

const Have = z.object({
  have: z.record(z.string().regex(/^\d{1,9}$/), z.tuple([z.number().int().min(0), z.number().int().min(0)])),
});

@Section('Chats')
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Member('Everything this device missed')
  @Post()
  @HttpCode(200)
  since(@Input(Have) { have }: z.infer<typeof Have>, @Me() me: Actor) {
    return this.sync.since(me, have);
  }
}

@Section('Chats')
@Controller('chats')
export class ChatsController {
  constructor(
    private readonly chats: ChatsService,
    private readonly messages: MessagesService,
  ) {}

  @Member('All my chats, newest first')
  @Get()
  list(@Me() me: Actor) {
    return this.chats.list(me);
  }

  @Member('Opens the chat with a person')
  @Post('direct')
  @HttpCode(200)
  direct(@Input(Direct) input: z.infer<typeof Direct>, @Me() me: Actor) {
    return this.chats.openDirect(me, input.userId);
  }

  @Member('One chat with its members')
  @Get(':id')
  read(@Id() chatId: number, @Me() me: Actor) {
    return this.chats.read(me, chatId);
  }

  @Member('Accepts a chat that a stranger started')
  @Post(':id/accept')
  @HttpCode(200)
  accept(@Id() chatId: number, @Me() me: Actor) {
    return this.chats.accept(me, chatId);
  }

  @Member('Refuses a chat that a stranger started')
  @Post(':id/refuse')
  @HttpCode(204)
  refuse(@Id() chatId: number, @Me() me: Actor) {
    return this.chats.refuse(me, chatId);
  }

  @Member('Mutes, pins, archives or clears a chat, for me only')
  @Patch(':id/mine')
  arrange(@Id() chatId: number, @Input(Arrange) input: z.infer<typeof Arrange>, @Me() me: Actor) {
    return this.chats.arrange(me, chatId, input);
  }

  @Member('Says how far I received and read')
  @Post(':id/marks')
  @HttpCode(204)
  mark(@Id() chatId: number, @Input(Marks) input: z.infer<typeof Marks>, @Me() me: Actor) {
    return this.chats.mark(me, chatId, input);
  }

  @Member('One page of messages')
  @Get(':id/messages')
  page(@Id() chatId: number, @Filters(Page) page: z.infer<typeof Page>, @Me() me: Actor) {
    return this.messages.page(me, chatId, page);
  }

  @Member('Sends a locked message. Sent twice, it is stored once')
  @Post(':id/messages')
  @HttpCode(200)
  send(@Id() chatId: number, @Input(Sending) input: z.infer<typeof Sending>, @Me() me: Actor) {
    return this.messages.send(me, chatId, input);
  }
}
