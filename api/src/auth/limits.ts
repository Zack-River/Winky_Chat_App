import { Injectable } from '@nestjs/common';
import { Problem } from '../common/problem.js';
import { RedisService } from '../database/redis.service.js';

const minute = 60;

/** How often one person or address may do something. Counted before the work, so many at once cannot slip past. */
export const limits = {
  join: [10, 60 * minute],
  signInHere: [5, 15 * minute], // one name from one address
  signInName: [50, 15 * minute], // one name from everywhere
  signInFrom: [100, 15 * minute], // one address, any name
  secondStep: [5, 5 * minute],
  confirm: [5, 15 * minute],
  forgot: [3, 60 * minute],
  code: [20, 15 * minute],
  lookup: [60, minute],
  report: [10, 60 * minute],
  newChat: [30, 60 * minute],
  message: [240, minute],
  call: [30, 10 * minute],
  claim: [300, minute],
  mail: [600, minute],
  file: [120, 10 * minute],
} satisfies Record<string, [number, number]>;

@Injectable()
export class Limits {
  constructor(private readonly redis: RedisService) {}

  async use(name: keyof typeof limits, who: string | number): Promise<void> {
    const [most, seconds] = limits[name];
    if ((await this.redis.count(`limit:${name}:${who}`, seconds)) > most) throw new Problem('wait_a_little', 429);
  }

  forgive = (name: keyof typeof limits, who: string | number) => this.redis.del(`limit:${name}:${who}`);
}
