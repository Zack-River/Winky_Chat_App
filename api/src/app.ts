import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import type { LogLevel, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module.js';

/** Builds the server. Tests use the same one. */
export async function createApp(module: Type = AppModule, logger?: LogLevel[]): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    trustProxy: (_address, hop) => hop === 0,
    bodyLimit: 512 * 1024,
    genReqId: () => randomUUID(),
  });
  const server = adapter.getInstance();
  // Files pass through to the disk as they arrive.
  const large = { bodyLimit: 101 * 1024 * 1024 };
  server.addContentTypeParser('application/octet-stream', large, (_request, body, done) => done(null, body));
  // The call server signs its news as they were written, so they are read as text.
  const asText = { parseAs: 'string' as const, bodyLimit: 256 * 1024 };
  server.addContentTypeParser('application/webhook+json', asText, (_request, body, done) => done(null, body));
  const app = await NestFactory.create<NestFastifyApplication>(module, adapter, { abortOnError: false, logger });

  app.setGlobalPrefix('api');
  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { 'script-src': ["'self'", "'unsafe-inline'"], 'upgrade-insecure-requests': null },
    },
  });
  // Answers hold private data, so nothing on the way may keep a copy.
  server.addHook('onRequest', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  const description = new DocumentBuilder()
    .setTitle('Winky API')
    .setDescription('Errors share one shape: { code, fields?, details? }.')
    .build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, description), {
    jsonDocumentUrl: 'api/docs.json',
  });
  return app;
}
