// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PetProposalDecisionEvent } from './use-pet-proposal';
import { reportProposalDecision } from './report-proposal-decision';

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
  afterEach(() => vi.unstubAllGlobals());

  it('以 keepalive 上报 selfKey/动作/结果/评分理由，保证关窗动作也能落账', async () => {
    const fetchMock = vi.fn(async () => new Response('{"success":true,"data":{}}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const event: PetProposalDecisionEvent = { candidate, outcome: 'accepted' };
    await reportProposalDecision('vrm:builtin:xuetuan', event);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe('/api/self/life/decisions');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({
      selfKey: 'vrm:builtin:xuetuan',
      actionId: 'theater-open',
      outcome: 'accepted',
      score: 0.63,
      reasons: ['base:weight', 'bible:affinity'],
    });
  });

  it('无 selfKey/评分时不带多余字段，网络失败静默不抛错', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('offline'); });
    vi.stubGlobal('fetch', fetchMock);
    await expect(reportProposalDecision(undefined, {
      candidate: { ...candidate, lifeScore: undefined, lifeReasons: undefined },
      outcome: 'declined',
    })).resolves.toBeUndefined();
    const [, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ actionId: 'theater-open', outcome: 'declined' });
  });
});
