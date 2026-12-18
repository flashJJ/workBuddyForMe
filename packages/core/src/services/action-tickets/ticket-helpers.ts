/** v7.10 Task 0：RouteTicket 输入与结果 helper（外迁守 300 行门禁） */
import { ActionTicketValidationError } from './errors';
import type { RedeemResult, RouteTicket } from './types';

export function cloneTicket(ticket: RouteTicket): RouteTicket {
  return { ...ticket };
}

export function requireField(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ActionTicketValidationError('invalid_ticket_input', `${field} 必须为非空字符串`);
  }
  return value;
}

export function requireInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new ActionTicketValidationError('invalid_ticket_input', `${field} 必须为安全整数`);
  }
  return value;
}

export function isPromiseLike<T>(value: unknown): value is Promise<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export function denyResult(reasonCode: string): RedeemResult {
  return { status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode };
}

export function inUseResult(reasonCode: string): RedeemResult {
  return { status: 409, errorCode: 'ticket_in_use', reasonCode };
}
