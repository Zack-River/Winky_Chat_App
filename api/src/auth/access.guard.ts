import { type CanActivate, type ExecutionContext, Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { forbidden, Problem } from '../common/problem.js';
import { ACCESS, type Access } from './access.js';
import { Limits } from './limits.js';
import { COOKIE, SessionService } from './session.service.js';

@Injectable()
export class AccessGuard implements CanActivate, OnModuleInit {
  constructor(
    private readonly reflector: Reflector,
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly sessions: SessionService,
    private readonly limits: Limits,
  ) {}

  /** A forgotten access rule stops the server instead of opening a door. */
  onModuleInit(): void {
    for (const { instance, metatype } of this.discovery.getControllers()) {
      const methods = Object.getPrototypeOf(instance) as Record<string, object>;
      for (const name of this.scanner.getAllMethodNames(methods)) {
        const isRoute = Reflect.hasMetadata('path', methods[name]);
        if (isRoute && !Reflect.hasMetadata(ACCESS, methods[name])) {
          throw new Error(`${metatype?.name}.${name} does not say who may use it.`);
        }
      }
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    // Browsers send this header themselves, and a page cannot fake it.
    const from = request.headers['sec-fetch-site'];
    if (request.method !== 'GET' && from && from !== 'same-origin' && from !== 'none') throw forbidden('other_website');

    const access = this.reflector.get<Access>(ACCESS, context.getHandler());
    if (access === 'public') return true;
    request.actor = await this.sessions.actor(request.cookies[COOKIE], request.ip);
    if (!request.actor) throw new Problem('sign_in_needed', 401);
    await this.limits.use('request', request.actor.id);
    if (access === 'admin' && request.actor.role !== 'ADMIN') throw forbidden();
    return true;
  }
}
