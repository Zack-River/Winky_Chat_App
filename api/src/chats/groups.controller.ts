import { Controller, Delete, HttpCode, Param, ParseIntPipe, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Id, id, Input, optionalText, text } from '../common/input.js';
import { GroupsService } from './groups.service.js';

const People = z.array(id).max(100);
const Group = z.object({ title: text(80), about: optionalText(300), userIds: People.default([]) });
const Added = z.object({ userIds: People.min(1) });
const Role = z.object({ role: z.enum(['OWNER', 'ADMIN', 'MEMBER']) });
const Settings = z
  .object({
    title: text(80),
    about: z.string().trim().max(300).nullable(),
    onlyAdminsWrite: z.boolean(),
    approveJoining: z.boolean(),
    disappearDays: z.union([z.literal(1), z.literal(7), z.literal(90)]).nullable(),
  })
  .partial();
const Link = z.object({
  days: z.number().int().min(1).max(30).nullable().default(null),
  uses: z.number().int().min(1).max(256).nullable().default(null),
});
const Code = z.object({ code: z.string().min(20).max(60) });
const UserId = () => Param('userId', ParseIntPipe);

@Section('Groups')
@Controller('chats')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Member('Makes a group')
  @Post('groups')
  create(@Input(Group) input: z.infer<typeof Group>, @Me() me: Actor) {
    return this.groups.create(me, input);
  }

  @Member('What a group link leads to')
  @Post('links/look')
  @HttpCode(200)
  look(@Input(Code) { code }: z.infer<typeof Code>, @Me() me: Actor) {
    return this.groups.look(me, code);
  }

  @Member('Joins a group with its link, or asks to')
  @Post('links/join')
  @HttpCode(200)
  join(@Input(Code) { code }: z.infer<typeof Code>, @Me() me: Actor) {
    return this.groups.join(me, code);
  }

  @Member('Changes the settings of a chat')
  @Patch(':id')
  settings(@Id() chatId: number, @Input(Settings) input: z.infer<typeof Settings>, @Me() me: Actor) {
    return this.groups.settings(me, chatId, input);
  }

  @Member('Adds people to a group')
  @Post(':id/members')
  @HttpCode(200)
  add(@Id() chatId: number, @Input(Added) { userIds }: z.infer<typeof Added>, @Me() me: Actor) {
    return this.groups.add(me, chatId, userIds);
  }

  @Member('Lets in someone who asked')
  @Post(':id/members/:userId/let-in')
  @HttpCode(200)
  letIn(@Id() chatId: number, @UserId() userId: number, @Me() me: Actor) {
    return this.groups.letIn(me, chatId, userId);
  }

  @Member('Makes someone admin, member or owner')
  @Put(':id/members/:userId/role')
  role(@Id() chatId: number, @UserId() userId: number, @Input(Role) { role }: z.infer<typeof Role>, @Me() me: Actor) {
    return this.groups.setRole(me, chatId, userId, role);
  }

  @Member('Takes someone out of a group')
  @Delete(':id/members/:userId')
  remove(@Id() chatId: number, @UserId() userId: number, @Me() me: Actor) {
    return this.groups.remove(me, chatId, userId);
  }

  @Member('Leaves a group')
  @Post(':id/leave')
  @HttpCode(204)
  leave(@Id() chatId: number, @Me() me: Actor) {
    return this.groups.leave(me, chatId);
  }

  @Member('Makes a new link to join, and ends the one before')
  @Post(':id/link')
  link(@Id() chatId: number, @Input(Link) input: z.infer<typeof Link>, @Me() me: Actor) {
    return this.groups.newLink(me, chatId, input);
  }

  @Member('Ends the link to join')
  @Delete(':id/link')
  @HttpCode(204)
  endLink(@Id() chatId: number, @Me() me: Actor) {
    return this.groups.endLink(me, chatId);
  }
}
