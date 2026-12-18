// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import {
  useTargetIndicator,
  type IndicatorCandidate,
  type TargetIndicatorActions,
  type UseTargetIndicatorOptions,
} from '..';

const BASE_TIME = 1_700_000_000_000;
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

function makeCandidate(id: string, x: number): IndicatorCandidate {
  return {
    candidateId: id, labelSummary: `候选 ${id}`, confidence: 0.8,
    target: makeTarget({ targetId: `target-${id}`, targetRect: { ...rect, x } }),
  };
}

type HookProps = {
  snapshot: ApproachStateSnapshot | null; generation?: number;
  candidates?: readonly IndicatorCandidate[];
  origin?: UseTargetIndicatorOptions['origin']; gate?: UseTargetIndicatorOptions['gate'];
};

function setup(actions: TargetIndicatorActions, initial: HookProps) {
  return renderHook(
    (props: HookProps) => useTargetIndicator({
      snapshot: props.snapshot,
      generation: props.generation ?? 1,
      spatialContext: context,
      viewport,
      candidates: props.candidates,
      origin: props.origin,
      gate: props.gate,
      actions,
    }),
    { initialProps: initial },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('v7.9 Task 6 指示会话 hook 生命周期', () => {
  it('无 approach 会话时不渲染任何指示、无定时器、操作无效（PetStage 无会话回归）', () => {
    const actions = { onConfirm: vi.fn(), onReselect: vi.fn(), onCancel: vi.fn() };
    const { result, unmount } = setup(actions, { snapshot: null, generation: 0 });
    expect(result.current.view).toBeNull();
    expect(result.current.geometry).toBeNull();
    expect(result.current.promptPlacement).toBeNull();
    expect(result.current.selectedCandidateId).toBeNull();
    expect(result.current.confirm()).toBe(false);
    expect(result.current.reselect()).toBe(false);
    expect(result.current.selectCandidate('a')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(actions.onConfirm).not.toHaveBeenCalled();
    expect(actions.onReselect).not.toHaveBeenCalled();
    expect(actions.onCancel).not.toHaveBeenCalled();
    unmount();

    const stopped = setup(actions, { snapshot: makeSnapshot({ phase: 'stopped', sessionId: null }) });
    expect(stopped.result.current.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('多义候选不自动选第一个；显式选择后确认带候选身份，重选清选择，取消清理视图与定时器', () => {
    const actions = { onConfirm: vi.fn(), onReselect: vi.fn(), onCancel: vi.fn() };
    const candidates = [makeCandidate('a', 200), makeCandidate('b', 250)];
    const { result } = setup(actions, { snapshot: makeSnapshot(), candidates });

    expect(result.current.view?.requiresSelection).toBe(true);
    expect(result.current.selectedCandidateId).toBeNull();
    expect(result.current.view?.selectedCandidateId).toBeNull();
    expect(result.current.confirm()).toBe(false);
    expect(actions.onConfirm).not.toHaveBeenCalled();
    expect(result.current.geometry?.frame).toEqual({ x: 100, y: 150, width: 120, height: 80 });
    expect(result.current.promptPlacement).toMatchObject({ overlapsTarget: false });
    expect(vi.getTimerCount()).toBe(1);

    expect(result.current.selectCandidate('missing')).toBe(false);
    act(() => { expect(result.current.selectCandidate('b')).toBe(true); });
    expect(result.current.selectedCandidateId).toBe('b');
    expect(result.current.view?.rect).toEqual({ ...rect, x: 250 });

    let accepted = false;
    act(() => { accepted = result.current.confirm(); });
    expect(accepted).toBe(true);
    expect(actions.onConfirm).toHaveBeenCalledWith({
      sessionKey: 'target-1@4:s1:1',
      generation: 1,
      targetId: 'target-b',
      observationGeneration: 4,
      candidateId: 'b',
    });
    expect(result.current.view).toMatchObject({ confirmed: true, promptVisible: false });
    expect(result.current.promptPlacement).toBeNull();

    act(() => { expect(result.current.reselect()).toBe(true); });
    expect(actions.onReselect).toHaveBeenCalledTimes(1);
    expect(result.current.selectedCandidateId).toBeNull();
    expect(result.current.view).toMatchObject({ confirmed: false, promptVisible: true });

    act(() => { result.current.cancel('user-cancelled'); });
    expect(actions.onCancel).toHaveBeenCalledWith(expect.objectContaining({
      sessionKey: 'target-1@4:s1:1',
      reason: 'user-cancelled',
    }));
    expect(result.current.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('TTL 到期自动清理并通知取消；卸载清除定时器且无残留', () => {
    const actions = { onCancel: vi.fn() };
    const expiring = makeSnapshot({ target: makeTarget({ expiresAt: BASE_TIME + 1000 }) });
    const { result } = setup(actions, { snapshot: expiring });
    expect(result.current.view).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    act(() => { vi.advanceTimersByTime(1000); });
    expect(actions.onCancel).toHaveBeenCalledTimes(1);
    expect(actions.onCancel.mock.calls[0]![0]).toMatchObject({ reason: 'expired' });
    expect(result.current.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const unmountActions = { onCancel: vi.fn() };
    const mounted = setup(unmountActions, { snapshot: makeSnapshot() });
    expect(vi.getTimerCount()).toBe(1);
    mounted.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(unmountActions.onCancel).not.toHaveBeenCalled();
  });

  it('旧 generation/旧会话的待决 Promise 不驱动新 UI', async () => {
    let resolveConfirm: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => { resolveConfirm = resolve; });
    const actions = { onConfirm: vi.fn(() => pending), onCancel: vi.fn() };
    const { result, rerender } = setup(actions, { snapshot: makeSnapshot(), generation: 1 });
    let accepted = false;
    act(() => { accepted = result.current.confirm(); });
    expect(accepted).toBe(true);
    expect(result.current.view?.confirmed).toBe(false);
    expect(result.current.view?.promptVisible).toBe(true);

    const updated = makeSnapshot({
      epoch: 2,
      sessionId: 'target-1@5:s2',
      target: makeTarget({ observationGeneration: 5, targetRect: { ...rect, x: 250 } }),
    });
    rerender({ snapshot: updated, generation: 2 });
    expect(result.current.view?.sessionKey).toBe('target-1@5:s2:2');
    expect(result.current.view?.rect).toEqual({ ...rect, x: 250 });

    await act(async () => {
      resolveConfirm();
      await pending;
    });
    expect(result.current.view).toMatchObject({ confirmed: false, promptVisible: true, generation: 2 });
  });

  it('遮挡/关闭/窗口外/点击 pet 别处均清理高亮与定时器；点击确认控件不触发取消', () => {
    const actions = { onCancel: vi.fn() };
    const occluded = setup(actions, { snapshot: makeSnapshot() });
    expect(occluded.result.current.view).not.toBeNull();
    act(() => { occluded.result.current.invalidate('occluded'); });
    expect(actions.onCancel).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'occluded' }));
    expect(occluded.result.current.view).toBeNull();
    occluded.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const outside = setup(actions, { snapshot: makeSnapshot() });
    const outsideNode = document.createElement('div');
    document.body.appendChild(outsideNode);
    act(() => { outsideNode.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(actions.onCancel).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'user-clicked-elsewhere' }));
    expect(outside.result.current.view).toBeNull();
    outsideNode.remove();
    outside.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const interactive = setup(actions, { snapshot: makeSnapshot() });
    const prompt = document.createElement('div');
    prompt.setAttribute('data-pet-indicator-interactive', 'true');
    const button = document.createElement('span');
    prompt.appendChild(button);
    document.body.appendChild(prompt);
    act(() => { button.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(interactive.result.current.view).not.toBeNull();
    prompt.remove();
    interactive.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const closing = setup(actions, { snapshot: makeSnapshot() });
    expect(vi.getTimerCount()).toBe(1);
    closing.rerender({ snapshot: makeSnapshot({ phase: 'stopped', sessionId: null }), generation: 2 });
    expect(closing.result.current.view).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('忙碌 gate 阻止后台建议弹出，用户明确请求仍可显示；睡眠/安静始终隐藏', () => {
    const actions = { onCancel: vi.fn() };
    const background = setup(actions, {
      snapshot: makeSnapshot(), origin: 'background', gate: { speaking: true },
    });
    expect(background.result.current.view).toBeNull();
    expect(background.result.current.promptPlacement).toBeNull();
    expect(background.result.current.geometry).toBeNull();

    const userRequest = setup(actions, {
      snapshot: makeSnapshot(), origin: 'user-request', gate: { speaking: true, meeting: true },
    });
    expect(userRequest.result.current.view).not.toBeNull();

    const sleeping = setup(actions, {
      snapshot: makeSnapshot(), origin: 'user-request', gate: { sleeping: true },
    });
    expect(sleeping.result.current.view).toBeNull();
  });

  it('needs_confirmation 空候选时 confirm() 拒绝确认；I18nProvider en 下解析英文文案', () => {
    const actions = { onConfirm: vi.fn(), onReselect: vi.fn(), onCancel: vi.fn() };
    const needs = makeSnapshot({
      target: makeTarget({ verificationState: 'needs_confirmation', actionable: false }),
    });
    const { result } = setup(actions, { snapshot: needs, origin: 'user-request' });
    expect(result.current.view).toMatchObject({ confirmDisabled: true, candidatesUnavailable: true });
    expect(result.current.confirm()).toBe(false);
    expect(actions.onConfirm).not.toHaveBeenCalled();

    const en = renderHook(() => useTargetIndicator({
      snapshot: needs, generation: 1, spatialContext: context, viewport, origin: 'user-request',
    }), {
      wrapper: ({ children }) => (
        <I18nProvider skipHydration initialLocale="en-US">{children}</I18nProvider>
      ),
    });
    expect(en.result.current.view).toMatchObject({
      promptTitle: 'Candidates unavailable',
      promptHint: 'Could not list candidates; reselect or cancel',
      confirmDisabled: true,
    });
    expect(en.result.current.view?.copy.promptAriaLabel).toBe('Target confirmation');
    expect(en.result.current.view?.copy.reselectLabel).toBe('Reselect');
  });
});
