// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import type { PetProposalDecisionEvent } from './use-pet-proposal';
import { reportProposalDecision } from './report-proposal-decision';

const server = setupMsw();
const nodeAbort = transferableAbortController();
const stubNodeAbort = () => {
  vi.stubGlobal('AbortController', nodeAbort.constructor);
  vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);
};
stubNodeAbort();

const candidate = {
  id: 'theater-open' as const,
  messageKey: 'pet.proposal.askTheater' as const,
  weight: 14,
  cooldownMs: 300_000,
  declineCooldownMs: 300_000,
  lifeScore: 0.63,
  lifeReasons: ['base:weight', 'bible:affinity'],
};

describe('v7.12 reportProposalDecision', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    stubNodeAbort();
  });

  it('以 keepalive 上报 selfKey/动作/结果/评分理由，保证关窗动作也能落账', async () => {
    let received: { url: string; method: string; contentType: string | null; body: unknown } | null = null;
    server.use(http.post('*/api/self/life/decisions', async ({ request }) => {
      received = {
        url: new URL(request.url).pathname,
        method: request.method,
        contentType: request.headers.get('content-type'),
        body: await request.json(),
      };
      return HttpResponse.json({ success: true, data: {} });
    }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const event: PetProposalDecisionEvent = { candidate, outcome: 'accepted' };
    await reportProposalDecision('vrm:builtin:xuetuan', event);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(received).toEqual({
      url: '/api/self/life/decisions',
      method: 'POST',
      contentType: 'application/json',
      body: {
        selfKey: 'vrm:builtin:xuetuan',
        actionId: 'theater-open',
        outcome: 'accepted',
        score: 0.63,
        reasons: ['base:weight', 'bible:affinity'],
      },
    });
  });

  it('无 selfKey/评分时不带多余字段，网络失败静默不抛错', async () => {
    const bodies: unknown[] = [];
    server.use(http.post('*/api/self/life/decisions', async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.error();
    }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(reportProposalDecision(undefined, {
      candidate: { ...candidate, lifeScore: undefined, lifeReasons: undefined },
      outcome: 'declined',
    })).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalled();
    expect(bodies).toEqual([{ actionId: 'theater-open', outcome: 'declined' }]);
  });
});
