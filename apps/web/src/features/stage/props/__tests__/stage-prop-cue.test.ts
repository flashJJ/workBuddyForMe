// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyStagePropCue, type StagePropCueController } from '../stage-prop-cue';
import { useStagePropCue } from '../use-stage-prop-cue';

afterEach(() => vi.useRealTimers());

function setup(overrides: Partial<StagePropCueController> = {}) {
  const calls: string[] = [];
  const controller: StagePropCueController = {
    showProp: vi.fn(async (id: string, on = true) => {
      calls.push(`show:${id}:${on}`);
      return true;
    }),
    attachProp: vi.fn(async (id: string, on = true) => {
      calls.push(`attach:${id}:${on}`);
      return true;
    }),
    useProp: vi.fn((id: string) => {
      calls.push(`use:${id}`);
      return true;
    }),
    sitAtProp: vi.fn((id: string) => {
      calls.push(`sit:${id}`);
      return { ok: true, reasons: [] };
    }),
    standUp: vi.fn(() => {
      calls.push('stand');
    }),
    ...overrides,
  };
  return { controller, calls };
}

describe('applyStagePropCue', () => {
  it('sit 先请求显示座椅，再交给走近/入座序列', () => {
    const { controller, calls } = setup();
    expect(applyStagePropCue(controller, { action: 'sit', prop: 'chair' })).toBe(true);
    expect(calls).toEqual(['show:chair:true', 'sit:chair']);
  });

  it('座椅未就绪或序列忙碌时返回 false，供 StageActor 重试', () => {
    const sitAtProp = vi.fn(() => ({ ok: false, reasons: ['prop-not-mounted'] }));
    const { controller } = setup({ sitAtProp });
    expect(applyStagePropCue(controller, { action: 'sit', prop: 'chair' })).toBe(false);
  });

  it('hide 只请求隐藏；起身由 release 按实例归属处理，避免广播误伤其他演员', () => {
    const { controller, calls } = setup();
    expect(applyStagePropCue(controller, { action: 'hide', prop: 'chair', seat: true })).toBe(true);
    expect(applyStagePropCue(controller, { action: 'hide', prop: 'teacup' })).toBe(true);
    expect(calls).toEqual(['show:chair:false', 'show:teacup:false']);
  });

  it('stand 幂等且不要求座椅能力', () => {
    const { controller, calls } = setup();
    expect(applyStagePropCue(controller, { action: 'stand', prop: 'chair' })).toBe(true);
    expect(calls).toEqual(['stand']);
  });

  it('use 只有在道具动画已受理时返回 true', () => {
    const ready = setup();
    expect(applyStagePropCue(ready.controller, { action: 'use', prop: 'teacup' })).toBe(true);
    const pending = setup({ useProp: () => false });
    expect(applyStagePropCue(pending.controller, { action: 'use', prop: 'teacup' })).toBe(false);
  });

  it('show/attach 与 detach 保持原有显隐和挂接语义', () => {
    const { controller, calls } = setup();
    expect(applyStagePropCue(controller, { action: 'show', prop: 'table' })).toBe(true);
    expect(applyStagePropCue(controller, { action: 'attach', prop: 'teacup' })).toBe(true);
    expect(applyStagePropCue(controller, { action: 'detach', prop: 'teacup' })).toBe(true);
    expect(calls).toEqual([
      'show:table:true',
      'attach:teacup:true',
      'attach:teacup:false',
    ]);
  });
});

describe('useStagePropCue', () => {
  it('sit 首次未就绪后按 200ms 重试，成功后不再重复调用', async () => {
    vi.useFakeTimers();
    const sitAtProp = vi.fn()
      .mockReturnValueOnce({ ok: false, reasons: ['prop-not-mounted'] })
      .mockReturnValue({ ok: true, reasons: [] });
    const { controller } = setup({ sitAtProp });
    renderHook(() => useStagePropCue({
      enabled: true,
      cue: { action: 'sit', prop: 'chair' },
      cueKey: 1,
      getController: () => controller,
    }));
    expect(sitAtProp).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(sitAtProp).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(sitAtProp).toHaveBeenCalledTimes(2);
  });
});
