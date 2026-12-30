import { Injectable, type OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { link, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppConfig } from '../config.js';
import { Problem } from '../common/problem.js';

export interface Stored {
  path: string;
  size: number;
  sha256: Buffer<ArrayBuffer>;
}

/** Files on the server's disk. A file gets its place only when all of it has arrived. */
@Injectable()
export class FileStore implements OnModuleInit {
  private readonly arriving: string;

  constructor(private readonly config: AppConfig) {
    this.arriving = join(config.filesPath, 'arriving');
  }

  onModuleInit = async (): Promise<void> => void (await mkdir(this.arriving, { recursive: true }));

  private place = (path: string) => join(this.config.filesPath, path);

  private async newPath(): Promise<string> {
    const name = randomUUID();
    const path = join(name.slice(0, 2), name);
    await mkdir(dirname(this.place(path)), { recursive: true });
    return path;
  }

  async write(body: Readable, most: number): Promise<Stored> {
    const waiting = join(this.arriving, randomUUID());
    const hash = createHash('sha256');
    let size = 0;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, next) {
        size += chunk.length;
        if (size > most) return next(new Problem('too_large', 413));
        hash.update(chunk);
        next(null, chunk);
      },
    });
    try {
      await pipeline(body, count, createWriteStream(waiting));
      if (!size) throw new Problem('check_fields', 422, { file: 'empty' });
      const path = await this.newPath();
      await rename(waiting, this.place(path));
      return { path, size, sha256: Buffer.from(hash.digest()) };
    } catch (error) {
      await rm(waiting, { force: true });
      throw error;
    }
  }

  read = (path: string): ReadStream => createReadStream(this.place(path));

  /** A second name for the same bytes, so forwarding costs no space. Each name is removed alone. */
  async copy(path: string): Promise<string> {
    const next = await this.newPath();
    await link(this.place(path), this.place(next));
    return next;
  }

  async remove(paths: (string | null)[]): Promise<void> {
    await Promise.all(paths.map((path) => path && rm(this.place(path), { force: true })));
  }

  /** What stopped halfway more than a day ago. */
  async sweep(): Promise<void> {
    for (const name of await readdir(this.arriving)) {
      const file = join(this.arriving, name);
      const { mtimeMs } = await stat(file).catch(() => ({ mtimeMs: Date.now() }));
      if (Date.now() - mtimeMs > 86_400_000) await rm(file, { force: true });
    }
  }
}
