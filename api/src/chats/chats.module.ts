import { Module } from '@nestjs/common';
import { StoreModule } from '../files/store.module.js';
import { ChangesController } from './changes.controller.js';
import { ChangesService } from './changes.service.js';
import { GroupsController } from './groups.controller.js';
import { GroupsService } from './groups.service.js';
import { ChatsController, SyncController } from './chats.controller.js';
import { ChatsService } from './chats.service.js';
import { SyncService } from './sync.service.js';
import { MessagesService } from './messages.service.js';

@Module({
  imports: [StoreModule],
  controllers: [ChatsController, GroupsController, ChangesController, SyncController],
  providers: [ChatsService, MessagesService, GroupsService, ChangesService, SyncService],
  exports: [ChatsService, MessagesService, GroupsService],
})
export class ChatsModule {}
