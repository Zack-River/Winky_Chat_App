import { Injectable } from '@nestjs/common';
import { Problem } from '../common/problem.js';
import { RedisService } from '../database/redis.service.js';

const minute = 60;
const day = 86_400;

/** How often one person or address may do something. Counted before the work, so many at once cannot slip past. */
export const limits = {
  join: [10, 60 * minute],
  signInHere: [5, 15 * minute], // one name from one address
  signInName: [50, 15 * minute], // one name from everywhere
  signInFrom: [100, 15 * minute], // one address, any name
  passkey: [60, 15 * minute],
  secondStep: [5, 5 * minute],
  secondStepDay: [30, day],
  confirm: [5, 15 * minute],
  forgot: [3, 60 * minute],
  forgotName: [3, 60 * minute],
  code: [20, 15 * minute],
  lookup: [60, minute],
  report: [10, 60 * minute],
  newChat: [30, 60 * minute],
  message: [240, minute],
  call: [30, 10 * minute],
  claim: [300, minute],
  mail: [600, minute],
  file: [120, 10 * minute],
  fileBytes: [2 * 1024 ** 3, day],
  mailBytes: [100 * 1024 ** 2, 60 * minute],
  vouch: [30, 10 * minute],
  request: [1500, minute], // anything at all
} satisfies Record<string, [number, number]>;

/**
 * What counts as one address. A home gets a whole range of IPv6 addresses (a /64), and could take a new one
 * for each try. So all of the range counts together.
 */
export function network(address: string): string {
  const old = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (old || !address.includes(':')) return old ?? address;
  const [front, back] = address.split('%')[0].split('::');
  const groups = front.split(':').filter(Boolean);
  // "::" stands for as many zeros as are missing.
  const missing = back === undefined ? 0 : 8 - groups.length - back.split(':').filter(Boolean).length;
  const all = [...groups, ...Array<string>(Math.max(0, missing)).fill('0'), ...(back ?? '').split(':').filter(Boolean)];
  return `${all
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}

@Injectable()
export class Limits {
  constructor(private readonly redis: RedisService) {}

  async use(name: keyof typeof limits, who: string | number, amount = 1): Promise<void> {
    if (!(await this.fits(name, who, amount))) throw new Problem('wait_a_little', 429);
  }

  /** Counts too, and only says whether it is still allowed. */
  async fits(name: keyof typeof limits, who: string | number, amount = 1): Promise<boolean> {
    const [most, seconds] = limits[name];
    return (await this.redis.count(`limit:${name}:${who}`, seconds, amount)) <= most;
  }

  forgive = (name: keyof typeof limits, who: string | number) => this.redis.del(`limit:${name}:${who}`);
}
