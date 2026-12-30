import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { UserRole } from '../generated/prisma/enums.js';

/** The person making the request, and the device they make it from. */
export interface Actor {
  id: number;
  username: string;
  role: UserRole;
  deviceId: number;
  ip: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor?: Actor;
  }
}

export const Me = createParamDecorator(
  (_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<FastifyRequest>().actor,
);
