// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { preloadLocaleDict } from '@/lib/i18n/dicts/locale-dicts';
import { useTargetIndicator } from '..';
import {
  BASE_TIME,
  context,
  makeCandidate,
  makeSnapshot,
  makeTarget,
  rect,
  setup,
  viewport,
} from './support/target-indicator-hook-fixtures';

// v7.70 ARC-06：英文词典按需加载；en 文案断言前预热
beforeAll(async () => {
  await preloadLocaleDict('en-US');
});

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
