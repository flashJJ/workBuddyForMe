/** v7.10 Task 0：RouteTicket 非 issued 分流与绑定校验（从 route-ticket.ts 外提，守 260 行预警） */
import { denyResult, inUseResult } from './ticket-helpers';
import type { RedeemInput, RedeemResult, RouteTicket } from './types';

export function resultForNonIssued(ticket: RouteTicket): RedeemResult {
  switch (ticket.state) {
    case 'cancelled':
      return denyResult('TICKET_CANCELLED');
    case 'expired':
      return denyResult('TICKET_EXPIRED');
    case 'redeeming':
      return inUseResult('TICKET_IN_USE');
    case 'redeemed':
      return inUseResult('TICKET_ALREADY_REDEEMED');
    case 'denied':
      return inUseResult('TICKET_ALREADY_DENIED');
    case 'outcome_unknown':
      return inUseResult('TICKET_OUTCOME_UNKNOWN');
    default:
      return denyResult('TICKET_CANCELLED');
  }
}

export function bindingMismatch(
  ticket: RouteTicket,
  input: RedeemInput,
  now: number,
): string | null {
  if (input.route !== ticket.route) return 'ROUTE_MISMATCH';
  if (input.bodyHash !== ticket.bodyHash) return 'BODY_HASH_MISMATCH';
  if (input.targetId !== undefined && input.targetId !== ticket.targetId) return 'TARGET_STALE';
  if (
    input.observationGeneration !== undefined &&
    input.observationGeneration !== ticket.observationGeneration
  ) {
    return 'GENERATION_MISMATCH';
  }
  if (input.runGeneration !== undefined && input.runGeneration !== ticket.runGeneration) {
    return 'GENERATION_MISMATCH';
  }
  if (input.stopEpoch !== undefined && input.stopEpoch !== ticket.stopEpoch) {
    return 'STOP_EPOCH_CHANGED';
  }
  if (now >= ticket.expiresAt) return 'TICKET_EXPIRED';
  return null;
}
