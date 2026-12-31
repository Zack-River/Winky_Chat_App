import { Injectable } from '@nestjs/common';
import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');

const Environment = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  APP_KEY: z.string().regex(/^[0-9a-f]{64}$/, 'APP_KEY must be 64 hex characters: openssl rand -hex 32'),
  PORT: z.coerce.number().default(4000),
  /** The address people type. Passkeys belong to it. */
  PUBLIC_URL: z.url().default('http://localhost:5273'),
  COOKIE_SECURE: flag.default(true),
  /** Without it no email is sent, and "forgot password" says so. */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('Winky <winky@localhost>'),
  FILES_PATH: z.string().default('/data/files'),
  RUN_JOBS: flag.default(true),
  /** The server that carries sound and pictures. Without it everything else works, and calling says so. */
  LIVEKIT_URL: z.url().optional(),
  LIVEKIT_KEY: z.string().default('winky'),
  LIVEKIT_SECRET: z.string().min(32).optional(),
  /** More places that may carry notifications, besides those of the browsers. For tests. */
  PUSH_HOSTS: z.string().default(''),
});

/** Every setting the server reads from its environment, checked once at the start. */
@Injectable()
export class AppConfig {
  private readonly env = Environment.parse(process.env);

  readonly databaseUrl = this.env.DATABASE_URL;
  readonly redisUrl = this.env.REDIS_URL;
  readonly key = Buffer.from(this.env.APP_KEY, 'hex');
  readonly port = this.env.PORT;
  readonly publicUrl = new URL(this.env.PUBLIC_URL);
  readonly cookieSecure = this.env.COOKIE_SECURE;
  readonly smtpUrl = this.env.SMTP_URL;
  readonly mailFrom = this.env.MAIL_FROM;
  readonly filesPath = this.env.FILES_PATH;
  readonly runJobs = this.env.RUN_JOBS;
  readonly pushHosts = this.env.PUSH_HOSTS.split(',').filter(Boolean);
  readonly calls = this.env.LIVEKIT_URL &&
    this.env.LIVEKIT_SECRET && {
      url: this.env.LIVEKIT_URL,
      key: this.env.LIVEKIT_KEY,
      secret: this.env.LIVEKIT_SECRET,
    };
}
