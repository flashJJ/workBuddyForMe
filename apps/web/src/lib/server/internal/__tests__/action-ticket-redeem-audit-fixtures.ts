import { createHash } from 'node:crypto';
import { INTERNAL_CONTROL_TOKEN_HEADER } from '@wbfm/shared/schemas';
import type { AuditAppendInput } from '@wbfm/core/governance';
import {
  TicketStore,
  type RedeemRecheck,
} from '@wbfm/core/services';
import {
  createActionTicketRedeemHandler,
  type ActionTicketAuditSink,
} from '../index';

export const INTERNAL_TOKEN = 't'.repeat(64);
export const URL = 'http://127.0.0.1:42337/api/internal/v1/action-tickets/redeem';
const NOW = 1_700_000_000_000;
export const HASH = 'a'.repeat(64);
/** 含明文特征，用于断言任何审计字段都不落明文 ticketId */
export const TICKET_ID = 'ticket-secret-plaintext-0001';

export function makeRequest(body: string, headers: Record<string, string> = {}): Request {
  return new Request(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [INTERNAL_CONTROL_TOKEN_HEADER]: INTERNAL_TOKEN,
      ...headers,
    },
    body,
  });
}

export function envelope(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    ticketId: TICKET_ID,
    route: '/input/mouse-move',
    bodyHash: HASH,
    targetId: 'win-1',
    observationGeneration: 1,
    stopEpoch: 0,
    runGeneration: 1,
    ...overrides,
  });
}

export function makeStore(): TicketStore {
  return new TicketStore({ now: () => NOW });
}

export function issueTicket(store: TicketStore, overrides: Partial<Parameters<TicketStore['issue']>[0]> = {}) {
  return store.issue({
    ticketId: TICKET_ID,
    grantId: 'grant-1',
    runId: 'run-1',
    callId: 'call-1',
    attemptId: 'attempt-1',
    route: '/input/mouse-move',
    bodyHash: HASH,
    targetId: 'win-1',
    observationGeneration: 1,
    stopEpoch: 0,
    runGeneration: 1,
    issuedAt: NOW,
    ttlMs: 10_000,
    ...overrides,
  });
}

export function makeAudit(): { sink: ActionTicketAuditSink; calls: AuditAppendInput[] } {
  const calls: AuditAppendInput[] = [];
  return {
    sink: {
      safeAppend: (input: AuditAppendInput) => {
        calls.push(input);
        return null;
      },
    },
    calls,
  };
}

export function makeHandler(
  store: TicketStore,
  audit: ActionTicketAuditSink,
  recheck: RedeemRecheck = () => ({ ok: true }),
) {
  return createActionTicketRedeemHandler({
    store,
    recheck,
    audit,
    getExpectedToken: () => INTERNAL_TOKEN,
  });
}

export const PREFIX = createHash('sha256').update(TICKET_ID).digest('hex').slice(0, 8);
