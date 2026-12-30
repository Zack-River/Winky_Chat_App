import { HttpException } from '@nestjs/common';

/** An expected refusal. The code is stable, and the screens turn it into words. */
export class Problem extends HttpException {
  constructor(
    readonly code: string,
    status = 422,
    readonly fields?: Record<string, string>,
    readonly details?: Record<string, unknown>,
  ) {
    super(code, status);
  }
}

export const notFound = () => new Problem('not_found', 404);
export const forbidden = (code = 'not_allowed') => new Problem(code, 403);
export const outdated = () => new Problem('changed_by_someone_else', 409);
