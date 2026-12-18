/** v7.10 Task 0：AttemptGrant 迁移表与输入/键 helper（外迁守 300 行门禁） */
import {
  ActionTicketValidationError,
} from './errors';
import type { AttemptGrant, AttemptGrantState } from './types';

/** 完整迁移表（终态无出边；提交点/签发迁移由方法内部守卫） */
export const ALLOWED_TRANSITIONS: Record<AttemptGrantState, readonly AttemptGrantState[]> = {
  prepared: ['approved', 'cancelled', 'expired', 'failed'],
  approved: ['commit_started', 'cancelled', 'expired'],
  commit_started: ['ticket_issued', 'cancelled', 'failed'],
  ticket_issued: ['dispatched', 'cancelled', 'expired', 'failed'],
  dispatched: ['succeeded', 'failed', 'outcome_unknown'],
  cancelled: [],
  expired: [],
  failed: [],
  succeeded: [],
  outcome_unknown: [],
};

export function cloneGrant(grant: AttemptGrant): AttemptGrant {
  return { ...grant };
}

export function requireField(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ActionTicketValidationError('invalid_grant_input', `${field} 必须为非空字符串`);
  }
  return value;
}

export function requireInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new ActionTicketValidationError('invalid_grant_input', `${field} 必须为安全整数`);
  }
  return value;
}

export function attemptKey(runId: string, runGeneration: number, attemptId: string): string {
  return `${runId}\u0000${runGeneration}\u0000${attemptId}`;
}
