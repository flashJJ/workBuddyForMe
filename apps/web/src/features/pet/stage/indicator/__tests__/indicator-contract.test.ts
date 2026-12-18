import { describe, expect, it } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import { PET_ATTENTION_MAX_TTL_MS } from '@wbfm/shared/pet';
import {
  deriveIndicatorSessionKey,
  evaluateIndicatorGate,
  normalizeIndicatorCandidates,
  readIndicatorExpiresAt,
  resolveTargetIndicatorView,
  type IndicatorCandidate,
} from '../indicator-contract';

const rect = {
  space: 'dipGlobal' as const,
  x: 600,
  y: 300,
  width: 120,
  height: 80,
  displayId: 'd1',
  scaleFactor: 1.5,
  geometryVersion: 7,
  observedAt: 1000,
};

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1',
    observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
    kind: 'button',
    verificationState: 'verified',
    actionable: true,
    confidence: 0.95,
    targetRect: { ...rect },
    approachAnchor: null,
    observedAt: 1000,
    expiresAt: 5000,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<ApproachStateSnapshot> = {}): ApproachStateSnapshot {
  return {
    phase: 'indicating',
    epoch: 1,
    sessionId: 'target-1@4:s1',
    activityId: 'activity-1:s1',
    target: makeTarget(),
    plan: null,
    indication: null,
    movementId: 'roam-1:s1',
    windowGeneration: 3,
    lastPosition: null,
    stopReason: null,
    intents: [],
    ...overrides,
  };
}

function makeCandidate(id: string, overrides: Partial<SpatialTarget> = {}): IndicatorCandidate {
  return {
    candidateId: id,
    labelSummary: `候选 ${id}`,
    confidence: 0.8,
    target: makeTarget({ targetId: `target-${id}`, ...overrides }),
  };
}

describe('v7.9 Task 6 后台观察门控 gate', () => {
  it('后台建议在说话/会议/游戏/忙碌/勿扰时不主动弹出，空闲才放行', () => {
    expect(evaluateIndicatorGate({ origin: 'background', speaking: true }))
      .toMatchObject({ allow: false, reason: 'speaking', origin: 'background' });
    expect(evaluateIndicatorGate({ origin: 'background', voiceActive: true }))
      .toMatchObject({ allow: false, reason: 'speaking' });
    expect(evaluateIndicatorGate({ origin: 'background', meeting: true }))
      .toMatchObject({ allow: false, reason: 'meeting' });
    expect(evaluateIndicatorGate({ origin: 'background', game: true }))
      .toMatchObject({ allow: false, reason: 'game' });
    expect(evaluateIndicatorGate({ origin: 'background', busy: true }))
      .toMatchObject({ allow: false, reason: 'busy' });
    expect(evaluateIndicatorGate({ origin: 'background', dnd: true }))
      .toMatchObject({ allow: false, reason: 'dnd' });
    expect(evaluateIndicatorGate({ origin: 'background' }))
      .toMatchObject({ allow: true, reason: 'background-idle' });
  });

  it('用户明确请求可直接展示，但睡眠/安静始终拒绝；非法 gate fail-closed', () => {
    expect(evaluateIndicatorGate({
      origin: 'user-request', speaking: true, meeting: true, game: true, busy: true, dnd: true,
    })).toMatchObject({ allow: true, reason: 'user-request' });
    expect(evaluateIndicatorGate({ origin: 'user-request', sleeping: true }))
      .toMatchObject({ allow: false, reason: 'sleeping' });
    expect(evaluateIndicatorGate({ origin: 'user-request', quiet: true }))
      .toMatchObject({ allow: false, reason: 'quiet' });
    expect(evaluateIndicatorGate(null)).toMatchObject({ allow: false, reason: 'invalid-gate' });
  });
});

describe('v7.9 Task 6 typed 候选输入校验', () => {
  it('丢弃非法/重复候选、保留顺序并限制上限；绝不补造候选', () => {
    const valid = normalizeIndicatorCandidates([
      makeCandidate('a'),
      makeCandidate('a'),
      { candidateId: 'bad-label', labelSummary: ' ', confidence: 0.5, target: makeTarget() },
      { candidateId: 'bad-conf', labelSummary: 'x', confidence: 1.5, target: makeTarget() },
      { candidateId: 'bad-target', labelSummary: 'x', confidence: 0.5, target: { bad: true } },
      null,
      makeCandidate('b'),
    ]);
    expect(valid.map((candidate) => candidate.candidateId)).toEqual(['a', 'b']);
    expect(normalizeIndicatorCandidates('not-array')).toEqual([]);
    const nine = Array.from({ length: 9 }, (_, index) => makeCandidate(`c${index}`));
    expect(normalizeIndicatorCandidates(nine)).toHaveLength(8);
  });
});

describe('v7.9 Task 6 指示视图解析与歧义/低置信文案', () => {
  const baseInput = {
    snapshot: makeSnapshot(),
    generation: 1,
    now: 1200,
    gate: evaluateIndicatorGate({ origin: 'user-request' }),
  };

  it('活跃会话生成确定语气视图；无会话/停止/过期/门控拒绝均返回 null', () => {
    const view = resolveTargetIndicatorView(baseInput);
    expect(view).toMatchObject({
      sessionKey: 'target-1@4:s1:1',
      tone: 'confident',
      requiresSelection: false,
      confirmed: false,
      promptVisible: true,
      promptTitle: '是这个吗？',
      overlayLabel: '目标位置',
      rect: { x: 600, y: 300, width: 120, height: 80 },
    });
    expect(deriveIndicatorSessionKey(makeSnapshot(), 2)).toBe('target-1@4:s1:1');
    expect(deriveIndicatorSessionKey(makeSnapshot(), -1)).toBeNull();
    expect(resolveTargetIndicatorView({ ...baseInput, snapshot: null })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput, snapshot: makeSnapshot({ sessionId: null }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput, snapshot: makeSnapshot({ phase: 'stopped' }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({ ...baseInput, now: 5000 })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput,
      gate: evaluateIndicatorGate({ origin: 'background', speaking: true }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput,
      gate: evaluateIndicatorGate({ origin: 'user-request', quiet: true }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput,
      snapshot: makeSnapshot({ target: makeTarget({ verificationState: 'stale', actionable: false }) }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput,
      snapshot: makeSnapshot({ target: makeTarget({ verificationState: 'unlocated', actionable: false }) }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput,
      snapshot: makeSnapshot({ target: makeTarget({ targetRect: null }) }),
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput,
      snapshot: makeSnapshot({ target: makeTarget({ targetRect: { ...rect, space: 'physicalGlobal' as never } }) }),
    })).toBeNull();
  });

  it('低置信/needs_confirmation 使用不确定语气，不使用确定宣称', () => {
    const low = resolveTargetIndicatorView({
      ...baseInput,
      snapshot: makeSnapshot({
        target: makeTarget({ confidence: 0.5, actionable: false, verificationState: 'unverified' }),
      }),
    });
    expect(low).toMatchObject({ tone: 'uncertain', promptTitle: '可能是这个，是吗？', overlayLabel: '可能在这附近' });
    expect(low?.promptTitle).not.toContain('已识别');
    expect(low?.copy.uncertainHint).toContain('不确定');

    const ambiguous = resolveTargetIndicatorView({
      ...baseInput,
      snapshot: makeSnapshot({
        target: makeTarget({ verificationState: 'needs_confirmation', actionable: false }),
      }),
    });
    expect(ambiguous).toMatchObject({
      tone: 'uncertain', promptTitle: '暂时无法列出候选', candidatesUnavailable: true,
      confirmDisabled: true, requiresSelection: false,
    });
    expect(ambiguous?.promptHint).toBe('未能列出候选，可重选或取消');
  });

  it('多义候选要求显式选择，不自动选第一个；选中候选后视图/矩形跟随该候选', () => {
    const candidates = [
      makeCandidate('a', { targetRect: { ...rect, x: 600 } }),
      makeCandidate('b', { targetRect: { ...rect, x: 760 } }),
    ];
    const initial = resolveTargetIndicatorView({ ...baseInput, candidates });
    expect(initial).toMatchObject({
      requiresSelection: true,
      selectedCandidateId: null,
      tone: 'uncertain',
      promptTitle: '可能是指下面哪一个？',
      rect: { x: 600 },
    });
    expect(initial?.targetId).toBe('target-1');

    const invalidSelection = resolveTargetIndicatorView({
      ...baseInput, candidates, selectedCandidateId: 'missing',
    });
    expect(invalidSelection?.selectedCandidateId).toBeNull();
    expect(invalidSelection?.targetId).toBe('target-1');

    const selected = resolveTargetIndicatorView({
      ...baseInput, candidates, selectedCandidateId: 'b',
    });
    expect(selected).toMatchObject({
      selectedCandidateId: 'b',
      targetId: 'target-b',
      rect: { x: 760 },
      confidence: 0.8,
    });
  });

  it('确认/取消绑定 session+epoch；同会话 generation 变化不重置；TTL 与 attention 上限一致', () => {
    const key = deriveIndicatorSessionKey(makeSnapshot(), 1)!;
    const confirmed = resolveTargetIndicatorView({
      ...baseInput, confirmedSessionKey: key,
    });
    expect(confirmed).toMatchObject({ confirmed: true, promptVisible: false, tone: 'confident' });
    expect(resolveTargetIndicatorView({ ...baseInput, dismissedSessionKey: key })).toBeNull();
    // 同一 session+epoch 的事件 generation 递增不得让已确认/已取消状态失效。
    expect(resolveTargetIndicatorView({
      ...baseInput, generation: 2, dismissedSessionKey: key,
    })).toBeNull();
    expect(resolveTargetIndicatorView({
      ...baseInput, generation: 2, confirmedSessionKey: key,
    })).toMatchObject({ confirmed: true, promptVisible: false });
    const newEpoch = resolveTargetIndicatorView({
      ...baseInput, snapshot: makeSnapshot({ epoch: 2 }), dismissedSessionKey: key,
    });
    expect(newEpoch).not.toBeNull();

    const longTtl = makeSnapshot({
      target: makeTarget({ expiresAt: 1000 + PET_ATTENTION_MAX_TTL_MS + 60_000 }),
    });
    expect(readIndicatorExpiresAt(longTtl)).toBe(1000 + PET_ATTENTION_MAX_TTL_MS);
    expect(resolveTargetIndicatorView({
      ...baseInput, snapshot: longTtl, now: 1000 + PET_ATTENTION_MAX_TTL_MS,
    })).toBeNull();
  });
});
