import { expect } from 'vitest';
import { AttemptGrantStore } from '../attempt-grant';
import { TicketStore } from '../route-ticket';
import type { AttemptGrantInput, IssueTicketParams } from '../types';

export function setup(start = 1_000) {
  let now = start;
  let seq = 0;
  const store = new AttemptGrantStore({
    now: () => now,
    generateGrantId: () => `grant-${++seq}`,
  });
  const tickets = new TicketStore({
    now: () => now,
    generateTicketId: () => `ticket-${++seq}`,
  });
  return {
    store,
    tickets,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

export type Ctx = ReturnType<typeof setup>;

export function input(overrides: Partial<AttemptGrantInput> = {}): AttemptGrantInput {
  return {
    runId: 'run-1',
    callId: 'call-1',
    attemptId: 'attempt-1',
    toolName: 'mouse_click',
    route: '/input/mouse-click',
    targetId: 'target-1',
    observationGeneration: 1,
    policyHash: 'policy-1',
    runGeneration: 1,
    stopEpoch: 1,
    argsHash: 'hash-1',
    ...overrides,
  };
}

export function readyToCommit(
  ctx: Ctx,
  overrides: Partial<AttemptGrantInput> = {},
): string {
  const grant = ctx.store.prepare(input(overrides));
  ctx.store.approve(grant.grantId);
  expect(ctx.store.commitStarted(grant.grantId).ok).toBe(true);
  return grant.grantId;
}

export function issueFor(ctx: Ctx, grantId: string, extra: Partial<IssueTicketParams> = {}) {
  const grant = ctx.store.get(grantId)!;
  return ctx.store.issueTicket(grantId, {
    bodyHash: grant.argsHash,
    targetId: grant.targetId,
    issuer: ctx.tickets,
    ...extra,
  });
}

export function issuedGrant(
  ctx: Ctx,
  attemptId: string,
  overrides: Partial<AttemptGrantInput> = {},
): string {
  const grantId = readyToCommit(ctx, { attemptId, ...overrides });
  expect(issueFor(ctx, grantId).ok).toBe(true);
  return grantId;
}
