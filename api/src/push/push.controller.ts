import { Controller, Delete, Get, HttpCode, Put } from '@nestjs/common';
import { z } from 'zod';
import { Member, Section } from '../auth/access.js';
import { type Actor, Me } from '../auth/actor.js';
import { Input } from '../common/input.js';
import { PushService } from './push.service.js';

const bytes = (count: number) =>
  z
    .string()
    .max(200)
    .refine((value) => Buffer.from(value, 'base64url').length === count, { message: 'invalid_format' });
const Subscription = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: bytes(65), auth: bytes(16) }),
});

@Section('Notifications')
@Controller('me/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Member('Whether this device gets notifications, and the key to ask for them')
  @Get()
  state(@Me() me: Actor) {
    return this.push.state(me);
  }

  @Member('Turns notifications on for this device')
  @Put()
  @HttpCode(204)
  turnOn(@Input(Subscription) input: z.infer<typeof Subscription>, @Me() me: Actor) {
    return this.push.turnOn(me, input);
  }

  @Member('Turns notifications off for this device')
  @Delete()
  @HttpCode(204)
  turnOff(@Me() me: Actor) {
    return this.push.turnOff(me);
  }
}
