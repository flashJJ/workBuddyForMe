// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  deriveIndicatorSessionKey,
  mergeExternalGateSignals,
  useExternalIndicatorSignals,
  useTargetIndicator,
  type IndicatorInvalidationReason,
  type IndicatorOrigin,
  type TargetIndicatorActions,
  type UseTargetIndicatorOptions,
} from '..';

const BASE_TIME = 1_700_000_000_000;
const REASONS = ['occluded', 'window-closed', 'scroll-gone', 'user-clicked-elsewhere'] as const;
const viewport = { width: 270, height: 480 };
const context: PetSpatialContext = {
  windowGeneration: 3, x: 100, y: 100, width: 270, height: 480,
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: BASE_TIME,
};
const rect = {
  space: 'dipGlobal' as const, x: 200, y: 250, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: BASE_TIME,
};

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null,
    observedAt: BASE_TIME, expiresAt: BASE_TIME + 5000, ...overrides,
  };
}

function makeSnapshot(overrides: Partial<ApproachStateSnapshot> = {}): ApproachStateSnapshot {
  return {
    phase: 'indicating', epoch: 1, sessionId: 'target-1@4:s1', activityId: 'activity-1:s1',
    target: makeTarget(), plan: null, indication: null, movementId: 'roam-1:s1',
    windowGeneration: 3, lastPosition: null, stopReason: null, intents: [], ...overrides,
  };
}

interface HarnessProps {
  snapshot: ApproachStateSnapshot | null;
  generation?: number;
  origin?: IndicatorOrigin;
  baseGate?: UseTargetIndicatorOptions['gate'];
  gateSignals?: unknown;
  onCancel?: TargetIndicatorActions['onCancel'];
  subscribe?: (emit: (raw: unknown) => void) => (() => void) | void;
}

function useHarness(props: HarnessProps) {
  const generation = props.generation ?? 1;
  const sessionKey = deriveIndicatorSessionKey(props.snapshot, generation);
  const invalidateRef = React.useRef<((reason: IndicatorInvalidationReason) => void) | null>(null);
  const external = useExternalIndicatorSignals({
    sessionKey,
    onInvalidate: (reason) => invalidateRef.current?.(reason),
    gateSignals: props.gateSignals,
    subscribe: props.subscribe,
  });
  const indicator = useTargetIndicator({
    snapshot: props.snapshot,
    generation,
    spatialContext: context,
    viewport,
    origin: props.origin,
    gate: mergeExternalGateSignals(props.baseGate ?? {}, external.gateSignals),
    actions: { onCancel: props.onCancel },
  });
  invalidateRef.current = indicator.invalidate;
  return { indicator, external, sessionKey };
}

function setup(initial: HarnessProps) {
  return renderHook((props: HarnessProps) => useHarness(props), { initialProps: initial });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('v7.9 Task 6 外部失效信号与指示生命周期集成', () => {
  it('四类外部失效原因各自清理 view/geometry/prompt/选中/TTL 定时器并去重', () => {
    for (const reason of REASONS) {
      const onCancel = vi.fn();
      const view = setup({ snapshot: makeSnapshot(), onCancel });
      expect(view.result.current.indicator.view).not.toBeNull();
      expect(view.result.current.indicator.geometry).not.toBeNull();
      expect(view.result.current.indicator.promptPlacement).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      const sessionKey = view.result.current.sessionKey!;
      expect(sessionKey).toBe('target-1@4:s1:1');

      let accepted = false;
      act(() => {
        accepted = view.result.current.external.ingest({ type: 'invalidation', sessionKey, reason });
      });
      expect(accepted).toBe(true);
      expect(view.result.current.indicator.view).toBeNull();
      expect(view.result.current.indicator.geometry).toBeNull();
      expect(view.result.current.indicator.promptPlacement).toBeNull();
      expect(view.result.current.indicator.selectedCandidateId).toBeNull();
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onCancel).toHaveBeenLastCalledWith(expect.objectContaining({ sessionKey, reason }));
      expect(vi.getTimerCount()).toBe(0);

      act(() => {
        expect(view.result.current.external.ingest({ type: 'invalidation', sessionKey, reason }))
          .toBe(false);
      });
      expect(onCancel).toHaveBeenCalledTimes(1);
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('已取消会话不复活；旧会话迟到信号不影响新会话', () => {
    const onCancel = vi.fn();
    const view = setup({ snapshot: makeSnapshot(), generation: 1, onCancel });
    const oldKey = view.result.current.sessionKey!;
    act(() => {
      expect(view.result.current.external.ingest({
        type: 'invalidation', sessionKey: oldKey, reason: 'occluded',
      })).toBe(true);
    });
    expect(view.result.current.indicator.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // 同一 session+epoch 的事件更新不得让已取消视图复活。
    view.rerender({
      snapshot: makeSnapshot({
        target: makeTarget({ observationGeneration: 5, targetRect: { ...rect, x: 250 } }),
      }),
      generation: 2,
      onCancel,
    });
    expect(view.result.current.sessionKey).toBe(oldKey);
    expect(view.result.current.indicator.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const newSnapshot = makeSnapshot({
      epoch: 2, sessionId: 'target-1@5:s2',
      target: makeTarget({ observationGeneration: 5, targetRect: { ...rect, x: 250 } }),
    });
    view.rerender({ snapshot: newSnapshot, generation: 3, onCancel });
    const newKey = view.result.current.sessionKey!;
    expect(newKey).toBe('target-1@5:s2:2');
    expect(newKey).not.toBe(oldKey);
    expect(view.result.current.indicator.view).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      expect(view.result.current.external.ingest({
        type: 'invalidation', sessionKey: oldKey, reason: 'scroll-gone',
      })).toBe(false);
    });
    expect(view.result.current.indicator.view).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    expect(onCancel).toHaveBeenCalledTimes(1);

    act(() => {
      expect(view.result.current.external.ingest({
        type: 'invalidation', sessionKey: newKey, reason: 'window-closed',
      })).toBe(true);
    });
    expect(view.result.current.indicator.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onCancel).toHaveBeenLastCalledWith(expect.objectContaining({
      sessionKey: newKey, reason: 'window-closed',
    }));
  });

  it('meeting/game 外部门控不绕过 background 阻断；user-request 仍受 sleeping/quiet 限制', () => {
    const cases: Array<{
      origin: IndicatorOrigin;
      baseGate?: HarnessProps['baseGate'];
      gateSignals?: unknown;
      visible: boolean;
    }> = [
      { origin: 'background', gateSignals: { meeting: true }, visible: false },
      { origin: 'background', gateSignals: { game: true }, visible: false },
      { origin: 'background', baseGate: { speaking: true }, gateSignals: { meeting: true }, visible: false },
      { origin: 'background', baseGate: { busy: true }, gateSignals: { game: true }, visible: false },
      { origin: 'background', baseGate: { sleeping: true }, gateSignals: { meeting: true }, visible: false },
      { origin: 'background', baseGate: { quiet: true }, gateSignals: { game: true }, visible: false },
      { origin: 'background', baseGate: { speaking: true }, visible: false },
      { origin: 'background', visible: true },
      { origin: 'background', gateSignals: { meeting: 'true', game: 0 }, visible: true },
      {
        origin: 'user-request',
        baseGate: { speaking: true, busy: true },
        gateSignals: { meeting: true, game: true },
        visible: true,
      },
      { origin: 'user-request', baseGate: { sleeping: true }, gateSignals: { meeting: true }, visible: false },
      { origin: 'user-request', baseGate: { quiet: true }, gateSignals: { game: true }, visible: false },
    ];
    for (const item of cases) {
      const view = setup({
        snapshot: makeSnapshot(), origin: item.origin, baseGate: item.baseGate,
        gateSignals: item.gateSignals,
      });
      if (item.visible) {
        expect(view.result.current.indicator.view, JSON.stringify(item)).not.toBeNull();
        expect(vi.getTimerCount()).toBe(1);
      } else {
        expect(view.result.current.indicator.view, JSON.stringify(item)).toBeNull();
        expect(view.result.current.indicator.geometry).toBeNull();
        expect(view.result.current.indicator.promptPlacement).toBeNull();
        // 会话仍活跃时既有 TTL 定时器保持现状（门控只抑制视图，不改变会话生命周期）。
        expect(vi.getTimerCount()).toBe(1);
      }
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('动态 meeting/game 门控信号阻断并恢复 background 建议；非法布尔不生效', () => {
    const view = setup({ snapshot: makeSnapshot(), origin: 'background' });
    const sessionKey = view.result.current.sessionKey!;
    expect(view.result.current.indicator.view).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      expect(view.result.current.external.ingest({
        type: 'gate', sessionKey, key: 'meeting', active: 'true',
      })).toBe(false);
    });
    expect(view.result.current.indicator.view).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      expect(view.result.current.external.ingest({
        type: 'gate', sessionKey, key: 'meeting', active: true,
      })).toBe(true);
    });
    expect(view.result.current.external.gateSignals).toEqual({ meeting: true, game: false });
    expect(view.result.current.indicator.view).toBeNull();
    expect(view.result.current.indicator.geometry).toBeNull();
    expect(view.result.current.indicator.promptPlacement).toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      expect(view.result.current.external.ingest({
        type: 'gate', sessionKey, key: 'meeting', active: false,
      })).toBe(true);
    });
    expect(view.result.current.indicator.view).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('只读订阅的外部失效清理当前视图；卸载或切换会话后的迟到回调不再生效', () => {
    const onCancel = vi.fn();
    const emitters: Array<(raw: unknown) => void> = [];
    const subscribe = (emit: (raw: unknown) => void) => {
      emitters.push(emit);
    };
    const view = setup({ snapshot: makeSnapshot(), onCancel, subscribe });
    const firstEmit = emitters[0]!;
    const oldKey = view.result.current.sessionKey!;
    act(() => {
      firstEmit({ type: 'invalidation', sessionKey: oldKey, reason: 'user-clicked-elsewhere' });
    });
    expect(view.result.current.indicator.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenLastCalledWith(expect.objectContaining({
      sessionKey: oldKey, reason: 'user-clicked-elsewhere',
    }));
    view.unmount();
    act(() => {
      firstEmit({ type: 'invalidation', sessionKey: oldKey, reason: 'occluded' });
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

