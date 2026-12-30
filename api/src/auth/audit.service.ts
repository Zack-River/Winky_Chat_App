import { Injectable } from '@nestjs/common';
import type { Tx } from '../database/database.service.js';

export type AuditAction =
  | 'joined'
  | 'password_changed'
  | 'password_reset'
  | 'email_changed'
  | 'two_step_on'
  | 'two_step_off'
  | 'passkey_added'
  | 'passkey_removed'
  | 'device_signed_out'
  | 'identity_replaced'
  | 'account_deleted';

/** Remembers changes to an account's safety, and what admins did. */
@Injectable()
export class AuditService {
  record(tx: Tx, action: AuditAction, userId: number, actorId: number | null = userId, details: object = {}) {
    return tx.auditEntry.create({ data: { action, userId, actorId, details } });
  }
}
