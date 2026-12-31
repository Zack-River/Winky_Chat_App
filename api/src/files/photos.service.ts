import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { buffer } from 'node:stream/consumers';
import { type Readable, Readable as Stream } from 'node:stream';
import { AccountService } from '../account/account.service.js';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { ChatsService } from '../chats/chats.service.js';
import { GroupsService } from '../chats/groups.service.js';
import { notFound, Problem } from '../common/problem.js';
import { DatabaseService } from '../database/database.service.js';
import { PeopleService } from '../people/people.service.js';
import { FileStore } from './file.store.js';

const most = 1024 * 1024;

const typeOf = (bytes: Buffer): string | undefined => {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return undefined;
};

/** Photos of people and groups. These are not locked: people see them before they share any key. */
@Injectable()
export class PhotosService implements OnModuleInit {
  constructor(
    private readonly database: DatabaseService,
    private readonly store: FileStore,
    private readonly people: PeopleService,
    private readonly groups: GroupsService,
    private readonly chats: ChatsService,
    private readonly account: AccountService,
    private readonly limits: Limits,
  ) {}

  onModuleInit(): void {
    this.account.onDelete.push(async (tx, id) => {
      const user = await tx.user.findUnique({ where: { id }, select: { photoPath: true } });
      await tx.user.update({ where: { id }, data: { photoPath: null } });
      await this.store.remove([user?.photoPath ?? null]);
    });
  }

  async setMine(me: Actor, body: Readable | null): Promise<void> {
    await this.limits.use('file', me.id);
    const path = body && (await this.keep(body));
    const { photoPath } = await this.database.user.findUniqueOrThrow({ where: { id: me.id } });
    await this.database.user.update({ where: { id: me.id }, data: { photoPath: path } });
    await this.store.remove([photoPath]);
  }

  async setGroup(me: Actor, id: number, body: Readable | null): Promise<void> {
    await this.limits.use('file', me.id);
    const path = body && (await this.keep(body));
    const old = await this.groups
      .asAdmin(me, id, async (tx, { chat }) => {
        await tx.chat.update({ where: { id }, data: { photoPath: path } });
        return chat.photoPath;
      })
      .catch(async (error) => {
        await this.store.remove([path]);
        throw error;
      });
    await this.store.remove([old]);
    await this.chats.changed(id);
  }

  async ofPerson(me: Actor, id: number) {
    const user = await this.database.user.findUnique({ where: { id }, select: { photoPath: true } });
    if (!user?.photoPath || !(await this.people.maySee(me.id, id, 'seePhoto'))) throw notFound();
    return this.open(user.photoPath);
  }

  async ofGroup(me: Actor, id: number) {
    const inside = { some: { userId: me.id, state: { not: 'REMOVED' as const } } };
    const chat = await this.database.chat.findFirst({ where: { id, members: inside }, select: { photoPath: true } });
    if (!chat?.photoPath) throw notFound();
    return this.open(chat.photoPath);
  }

  /** The first bytes decide, not what the sender calls it. So no web page can hide here as a picture. */
  private async keep(body: Readable): Promise<string> {
    let size = 0;
    const checked = Stream.from(
      (async function* () {
        for await (const chunk of body) {
          size += (chunk as Buffer).length;
          if (size > most) throw new Problem('too_large', 413);
          yield chunk;
        }
      })(),
    );
    const bytes = await buffer(checked);
    if (!typeOf(bytes)) throw new Problem('not_a_picture', 422);
    return (await this.store.write(Stream.from([bytes]), most)).path;
  }

  private async open(path: string): Promise<{ bytes: Buffer; type: string }> {
    const stream: ReadStream = this.store.read(path);
    const bytes = await buffer(stream);
    return { bytes, type: typeOf(bytes)! };
  }
}
