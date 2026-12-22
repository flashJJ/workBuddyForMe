import type { Memory } from '@wbfm/shared/types';

export function makeMemory(partial: Partial<Memory> & { id: string; content: string }): Memory {
  return {
    kind: 'fact',
    importance: 0.5,
    sourceConversationId: null,
    sourceMessageId: null,
    recallCount: 0,
    status: 'active',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-02T00:00:00.000Z',
    lastAccessedAt: null,
    scope: 'global',
    assistantId: null,
    source: 'legacy',
    pinned: false,
    confidence: 1,
    subjectKey: null,
    version: 1,
    supersededBy: null,
    validFrom: null,
    validTo: null,
    ttlAt: null,
    lastConfirmedAt: null,
    verificationStatus: 'unverified',
    evidence: null,
    verifiedAt: null,
    ...partial,
  };
}

export function ok(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const EMPTY_STATS = {
  total: 0,
  active: 0,
  archived: 0,
  superseded: 0,
  supersededRatio: 0,
  recallTotal: 0,
  zeroRecallRate: 0,
  userCorrections: 0,
  recentEvents: [],
};
