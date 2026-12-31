import { Module } from '@nestjs/common';
import { StoreModule } from '../files/store.module.js';
import { ChangesController } from './changes.controller.js';
import { ChangesService } from './changes.service.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';
import { ChatsController, SyncController } from './chats.controller.js';
import { LaterController } from './later.controller.js';
import { LaterService } from './later.service.js';
import { ChatsService } from './chats.service.js';
import { SyncService } from './sync.service.js';
import { MessagesService } from './messages.service.js';

@Module({
  imports: [StoreModule],
  controllers: [ChatsController, GroupsController, ChangesController, SyncController, LaterController],
  providers: [ChatsService, MessagesService, GroupsService, ChangesService, SyncService, LaterService],
  exports: [ChatsService, MessagesService, GroupsService, LaterService],
})
export class ChatsModule {}
