import { expect } from 'vitest';
import { TicketStore } from '../route-ticket';
import type { RedeemInput, RouteTicketIssueInput } from '../types';

export function setup(start = 1_000) {
  let now = start;
  let seq = 0;
  const store = new TicketStore({
    now: () => now,
    generateTicketId: () => `ticket-${++seq}`,
  });
  return {
    store,
    setNow: (value: number) => {
      now = value;
    },
  };
}

type Ctx = ReturnType<typeof setup>;

export function issueInput(overrides: Partial<RouteTicketIssueInput> = {}): RouteTicketIssueInput {
  return {
    grantId: 'grant-1',
    runId: 'run-1',
    callId: 'call-1',
    attemptId: 'attempt-1',
    route: '/input/mouse-click',
    bodyHash: 'hash-1',
    targetId: 'target-1',
    observationGeneration: 1,
    stopEpoch: 1,
    runGeneration: 1,
    ...overrides,
  };
}

export function issue(ctx: Ctx, overrides: Partial<RouteTicketIssueInput> = {}) {
  return ctx.store.issue(issueInput(overrides));
}

export function redeemInput(
  ticket: { ticketId: string; route: string; bodyHash: string },
  overrides: Partial<RedeemInput> = {},
): RedeemInput {
  return { ticketId: ticket.ticketId, route: ticket.route, bodyHash: ticket.bodyHash, ...overrides };
}

export function expectNoTicketIdEcho(result: object) {
  expect(Object.prototype.hasOwnProperty.call(result, 'ticketId')).toBe(false);
}
