import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Problem } from './problem.js';

const codes: Record<number, string> = {
  400: 'bad_request',
  401: 'sign_in_needed',
  403: 'not_allowed',
  404: 'not_found',
  413: 'too_large',
  415: 'wrong_type',
  429: 'too_many_requests',
};

const database: Record<string, [string, number]> = {
  P2002: ['already_exists', 409],
  P2003: ['refused_by_database', 422],
  P2004: ['refused_by_database', 422],
  P2025: ['not_found', 404],
};

/** Gives every error one shape: { code, fields?, details? }. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(error: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const request = host.switchToHttp().getRequest<FastifyRequest>();
    if (reply.sent) return;

    if (error instanceof Problem) {
      const { code, fields, details } = error;
      reply.status(error.getStatus()).send({ code, fields, details });
      return;
    }

    const known = database[(error as { code?: string }).code ?? ''];
    if (known) {
      reply.status(known[1]).send({ code: known[0] });
      return;
    }

    const status =
      error instanceof HttpException ? error.getStatus() : ((error as { statusCode?: number }).statusCode ?? 500);
    if (status < 500) {
      reply.status(status).send({ code: codes[status] ?? 'bad_request' });
      return;
    }

    const { stack, message } = error as Error;
    this.logger.error(`${request.method} ${request.routeOptions.url ?? ''} [${request.id}] ${stack ?? message}`);
    reply.status(500).send({ code: 'server_error', details: { reference: request.id } });
  }
}
