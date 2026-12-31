import { Injectable } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import type { Readable } from 'node:stream';
import type { Actor } from '../auth/actor.js';
import { Limits } from '../auth/limits.js';
import { notFound, Problem } from '../common/problem.js';
import { DatabaseService } from '../database/database.service.js';
import { sees } from '../chats/messages.service.js';
import { FileStore } from './file.store.js';

const most = 100 * 1024 * 1024;

/** Files of messages. They arrive locked, so their name, type and content are unknown here. */
@Injectable()
export class FilesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly store: FileStore,
    private readonly limits: Limits,
  ) {}

  /** The device names the file, so sending it again after a lost answer changes nothing. */
  async upload(me: Actor, chatId: number, id: string, body: Readable, bytes: number): Promise<void> {
    await this.mustBeIn(me, chatId);
    if (await this.isKnown(me, id)) return void body.resume();
    await this.limits.use('file', me.id);
    // Counted before a byte is written, so the disk of all is safe from one.
    await this.limits.use('fileBytes', me.id, Number.isInteger(bytes) ? Math.min(bytes, most) : most);
    const { path, size, sha256 } = await this.store.write(body, most);
    const data = { id, chatId, ownerId: me.id, path, sizeBytes: size, sha256, uploadedAt: new Date() };
    const { count } = await this.database.file.createMany({ data, skipDuplicates: true });
    if (count) return;
    await this.store.remove([path]);
    if (!(await this.isKnown(me, id))) throw new Problem('already_exists', 409);
  }

  /** For those who may read its message, and nobody else. */
  async read(me: Actor, id: string): Promise<{ stream: ReadStream; size: number }> {
    const file = await this.mustSee(me, id);
    return { stream: this.store.read(file.path), size: file.sizeBytes };
  }

  /** Forwarding: the same locked bytes under a new name in another chat. */
  async copy(me: Actor, id: string, chatId: number, newId: string): Promise<void> {
    const file = await this.mustSee(me, id);
    await this.mustBeIn(me, chatId);
    if (await this.isKnown(me, newId)) return;
    await this.limits.use('file', me.id);
    const path = await this.store.copy(file.path);
    const { sizeBytes, sha256 } = file;
    const data = { id: newId, chatId, ownerId: me.id, path, sizeBytes, sha256, uploadedAt: new Date() };
    await this.database.file.create({ data }).catch(async (error) => {
      await this.store.remove([path]);
      throw error;
    });
  }

  /** Uploaded, but the message never came. */
  async sweep(): Promise<void> {
    const old = { messageNumber: null, createdAt: { lt: new Date(Date.now() - 86_400_000) } };
    const rows = await this.database.file.findMany({ where: old, select: { id: true, path: true }, take: 1000 });
    await this.database.file.deleteMany({ where: { id: { in: rows.map(({ id }) => id) }, messageNumber: null } });
    await this.store.remove(rows.map(({ path }) => path));
    await this.store.sweep();
  }

  private async isKnown(me: Actor, id: string): Promise<boolean> {
    const known = await this.database.file.findUnique({ where: { id }, select: { ownerId: true } });
    if (known && known.ownerId !== me.id) throw new Problem('already_exists', 409);
    return known !== null;
  }

  private async mustBeIn(me: Actor, chatId: number): Promise<void> {
    const mine = await this.database.member.findUnique({ where: { chatId_userId: { chatId, userId: me.id } } });
    if (!mine) throw notFound();
    if (mine.state !== 'ACTIVE') throw new Problem('cannot_write', 403);
  }

  private async mustSee(me: Actor, id: string) {
    const file = await this.database.file.findUnique({
      where: { id },
      include: { message: true, chat: { include: { members: { where: { userId: me.id } } } } },
    });
    if (!file) throw notFound();
    const { members, ...chat } = file.chat;
    const isMine = file.ownerId === me.id && file.messageNumber === null;
    if (!isMine && !(members[0] && file.message && sees({ chat, mine: members[0] }, file.message))) throw notFound();
    return file;
  }
}
