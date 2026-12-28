// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePetProposal } from './use-pet-proposal';

function makeOptions(overrides: Partial<Parameters<typeof usePetProposal>[0]> = {}) {
  const execute = vi.fn(async () => undefined);
  const onDeclined = vi.fn();
  return {
    execute,
    onDeclined,
    options: {
      blocked: false,
      availability: { 'memory-share': true, 'desire-share': true },
      execute,
      onDeclined,
      random: () => 0,
      globalGapMs: 1_000,
      autoDismissMs: 10_000,
      ...overrides,
    },
  };
}

describe('v7.12 usePetProposal（第一人称征询状态机）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('点击提议→接受才执行；接受后该动作冷却且全局间隔内不再弹', async () => {
    let now = 100_000;
    const { options, execute } = makeOptions({ now: () => now });
    const { result } = renderHook(() => usePetProposal(options));

    act(() => {
      expect(result.current.offer()).toBe(true);
    });
    expect(result.current.proposal?.candidate.id).toBe('memory-share');
    const executed = result.current.proposal!.candidate;
    await act(async () => {
      result.current.accept();
    });
    expect(execute).toHaveBeenCalledWith(executed);
    expect(result.current.proposal).toBeNull();

    act(() => {
      expect(result.current.offer()).toBe(false);
    });
    now += 1_001;
    act(() => {
      expect(result.current.offer()).toBe(true);
    });
    expect(result.current.proposal?.candidate.id).toBe('desire-share');
  });

  it('观察建议征询按 preferredId 置顶：不被普通提案权重与人生排序压后', () => {
    const { options } = makeOptions({
      availability: { 'memory-share': true, 'chat-invite': true, 'observation-followup': true },
      observation: { summary: '用户正在填写报销单', suggestionText: '需要帮你核对字段吗？' },
    });
    const { result } = renderHook(() => usePetProposal(options));
    act(() => {
      expect(result.current.offer({ bypassGap: true, preferredId: 'observation-followup' })).toBe(true);
    });
    expect(result.current.proposal?.candidate.id).toBe('observation-followup');
    expect(result.current.proposal?.candidate.params?.summary).toBe('用户正在填写报销单');
  });

  it('首选观察候选处于冷却/不可用时静默，不回落普通人生提案', () => {
    const { options } = makeOptions({
      availability: { 'memory-share': true, 'chat-invite': true, 'observation-followup': true },
      observation: { summary: '用户正在填写报销单', suggestionText: '需要帮你核对字段吗？' },
    });
    const { result } = renderHook(() => usePetProposal(options));
    act(() => {
      expect(result.current.offer({ bypassGap: true, preferredId: 'observation-followup' })).toBe(true);
    });
    expect(result.current.proposal?.candidate.id).toBe('observation-followup');
    act(() => { result.current.decline(); });
    expect(result.current.proposal).toBeNull();
    act(() => {
      expect(result.current.offer({ bypassGap: true, preferredId: 'observation-followup' })).toBe(false);
    });
    expect(result.current.proposal).toBeNull();
  });

  it('拒绝后给出角色回应，该动作进入拒绝冷却，可从“换个”轮换候选', () => {
    let now = 200_000;
    const { options, onDeclined } = makeOptions({ now: () => now });
    const { result } = renderHook(() => usePetProposal(options));
    act(() => {
      result.current.offer();
    });
    expect(result.current.proposal?.hasMore).toBe(true);
    act(() => {
      result.current.next();
    });
    expect(result.current.proposal?.candidate.id).toBe('desire-share');
    act(() => {
      result.current.decline();
    });
    expect(onDeclined).toHaveBeenCalledTimes(1);
    expect(result.current.proposal).toBeNull();

    now += 2_000;
    act(() => {
      result.current.offer();
    });
    expect(result.current.proposal?.candidate.id).toBe('memory-share');
  });

  it('接受→完成与执行异常→中断按序回调 onDecision；拒绝回调 declined', async () => {
    let now = 400_000;
    const events: Array<{ id: string; outcome: string }> = [];
    const execute = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => usePetProposal({
      blocked: false,
      availability: { 'memory-share': true },
      execute,
      onDecision: (event) => { events.push({ id: event.candidate.id, outcome: event.outcome }); },
      now: () => now,
      random: () => 0,
      globalGapMs: 1_000,
      autoDismissMs: 10_000,
    }));
    act(() => {
      result.current.offer();
    });
    await act(async () => {
      result.current.accept();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(events.map((item) => item.outcome)).toEqual(['accepted', 'completed']);

    now += 180_001;
    act(() => {
      result.current.offer();
    });
    await act(async () => {
      result.current.accept();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(events.map((item) => item.outcome)).toEqual([
      'accepted', 'completed', 'accepted', 'interrupted',
    ]);

    const declinedEvents: string[] = [];
    const declinedOptions = makeOptions({
      onDecision: (event) => { declinedEvents.push(event.outcome); },
      now: () => now + 10_000,
    });
    const declinedHook = renderHook(() => usePetProposal(declinedOptions.options));
    act(() => {
      declinedHook.result.current.offer();
    });
    act(() => {
      declinedHook.result.current.decline();
    });
    expect(declinedEvents).toEqual(['declined']);
  });

  it('门禁中不提议；自动收起不扣动作冷却', () => {
    let now = 300_000;
    const { options } = makeOptions({ now: () => now });
    const { result, rerender } = renderHook(({ opts }) => usePetProposal(opts), {
      initialProps: { opts: { ...options, blocked: true } },
    });
    act(() => {
      expect(result.current.offer()).toBe(false);
    });
    rerender({ opts: options });
    act(() => {
      expect(result.current.offer()).toBe(true);
    });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.proposal).toBeNull();
    now += 2_000;
    act(() => {
      expect(result.current.offer()).toBe(true);
    });
  });
});
