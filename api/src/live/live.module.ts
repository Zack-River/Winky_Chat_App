import { Global, Module } from '@nestjs/common';
import { LiveService } from './live.service.js';
import { PresenceService } from './presence.service.js';

@Global()
@Module({ providers: [LiveService, PresenceService], exports: [LiveService, PresenceService] })
export class LiveModule {}
