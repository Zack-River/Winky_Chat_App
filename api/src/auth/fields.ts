import { z } from 'zod';
import { text } from '../common/input.js';

/** What people type about their account, checked the same way everywhere. */
export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_]{2,29}$/, 'invalid');
export const displayName = text(60);
export const newPassword = z.string().min(10).max(200);
export const password = z.string().min(1).max(200);
export const secretCode = z.string().min(20).max(100);
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
