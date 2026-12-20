import { describe, expect, it } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import { createTranslator, enUS, zhCN, type MessageNode } from '@wbfm/shared/i18n';
import {
  INDICATOR_COPY,
  evaluateIndicatorGate,
  resolveIndicatorCopy,
  resolveTargetIndicatorView,
  type IndicatorCandidate,
} from '../indicator-contract';

const rect = {
  space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
};

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null, observedAt: 1000, expiresAt: 5000, ...overrides,
  };
}

function makeSnapshot(overrides: Partial<ApproachStateSnapshot> = {}): ApproachStateSnapshot {
  return {
    phase: 'indicating', epoch: 1, sessionId: 'target-1@4:s1', activityId: 'activity-1:s1',
    target: makeTarget(), plan: null, indication: null, movementId: 'roam-1:s1',
    windowGeneration: 3, lastPosition: null, stopReason: null, intents: [], ...overrides,
  };
}

function makeCandidate(id: string): IndicatorCandidate {
  return {
    candidateId: id, labelSummary: `候选 ${id}`, confidence: 0.8,
    target: makeTarget({ targetId: `target-${id}` }),
  };
}

const needsSnapshot = () => makeSnapshot({
  target: makeTarget({ verificationState: 'needs_confirmation', actionable: false }),
});
const baseInput = {
  snapshot: needsSnapshot(), generation: 1, now: 1200,
  gate: evaluateIndicatorGate({ origin: 'user-request' }),
};

describe('v7.9 Task 6 候选空集/单候选/多候选确认语义', () => {
  it('needs_confirmation 空候选禁止确认且仅提示重选/取消；单候选不自动选中；多候选须显式选择', () => {
    const none = resolveTargetIndicatorView({ ...baseInput, snapshot: needsSnapshot() })!;
    expect(none).toMatchObject({
      candidatesUnavailable: true, confirmDisabled: true, requiresSelection: false,
      selectedCandidateId: null, tone: 'uncertain', promptTitle: '暂时无法列出候选',
    });
    expect(none.promptHint).toBe('未能列出候选，可重选或取消');

    const single = resolveTargetIndicatorView({
      ...baseInput, snapshot: needsSnapshot(), candidates: [makeCandidate('a')],
    })!;
    expect(single).toMatchObject({
      candidatesUnavailable: false, confirmDisabled: false, requiresSelection: false,
      selectedCandidateId: null, tone: 'uncertain', promptTitle: '可能是这个，是吗？',
    });
    expect(single.candidates).toHaveLength(1);
    expect(resolveTargetIndicatorView({
      ...baseInput, snapshot: needsSnapshot(), candidates: [makeCandidate('a')], selectedCandidateId: 'a',
    })).toMatchObject({ selectedCandidateId: 'a', targetId: 'target-a', confirmDisabled: false });

    const multi = resolveTargetIndicatorView({
      ...baseInput, snapshot: needsSnapshot(), candidates: [makeCandidate('a'), makeCandidate('b')],
    })!;
    expect(multi).toMatchObject({
      candidatesUnavailable: false, confirmDisabled: true, requiresSelection: true,
      selectedCandidateId: null, tone: 'uncertain', promptTitle: '可能是指下面哪一个？',
    });
    expect(resolveTargetIndicatorView({
      ...baseInput, snapshot: needsSnapshot(), candidates: [makeCandidate('a'), makeCandidate('b')],
      selectedCandidateId: 'b',
    })).toMatchObject({ confirmDisabled: false, selectedCandidateId: 'b', targetId: 'target-b' });
  });
});

describe('v7.9 Task 6 indicator 文案 i18n zh/en', () => {
  it('默认 zh 与词典一致；en 可切换且 zh/en 键集合对齐', () => {
    const zh = createTranslator(zhCN as MessageNode);
    const en = createTranslator(enUS as MessageNode, { fallbackDict: zhCN as MessageNode });
    expect(resolveIndicatorCopy(zh)).toEqual(INDICATOR_COPY);
    const enCopy = resolveIndicatorCopy(en);
    expect(enCopy).toMatchObject({
      confirmLabel: 'This one', cancelLabel: 'Cancel', promptAriaLabel: 'Target confirmation',
      candidatesUnavailableTitle: 'Candidates unavailable',
      confirmedOverlayHint: 'Confirmed · click elsewhere to cancel',
    });
    expect(enCopy.candidatesUnavailableHint).toContain('candidates');
    expect(Object.values(enCopy).every((value) => value.trim().length > 0)).toBe(true);
    const enView = resolveTargetIndicatorView({
      ...baseInput, snapshot: needsSnapshot(), copy: enCopy,
    })!;
    expect(enView).toMatchObject({ promptTitle: 'Candidates unavailable', confirmDisabled: true });
    expect(enView.promptHint).toBe('Could not list candidates; reselect or cancel');
    expect(Object.keys(enUS.pet?.indicator ?? {}).sort()).toEqual(Object.keys(zhCN.pet.indicator).sort());
  });
});
