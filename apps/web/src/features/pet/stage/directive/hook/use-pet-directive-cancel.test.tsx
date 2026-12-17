// @vitest-environment jsdom
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';
import type { PetDirectiveDebugApi } from '../runtime/debug';

afterEach(() => vi.useRealTimers());

describe('U1-3 cancellation outcome regressions', () => {
  it('本地 cancelAll 中止持续 sequence，且只回执一次', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    const { result } = setup(bridge);
    await act(async () => {
      emit({
        requestId: 'drag-seq',
        command: {
          kind: 'sequence',
          items: [
            { atMs: 0, directive: { kind: 'say', text: '继续演' } },
            { atMs: 1_000, directive: { kind: 'lighting', preset: 'warm' } },
          ],
          totalMs: 5_000,
        },
      });
      await flush();
    });
    expect(report).not.toHaveBeenCalled();

    await act(async () => {
      result.current();
      await flush();
    });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'drag-seq', status: 'aborted', reason: 'cancelled',
    }));
    const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };
    const recent = debugWindow.__petDirectiveDebug?.snapshot().recent ?? [];
    expect(recent).toHaveLength(1);
    expect(recent[0]).toMatchObject({
      requestId: 'drag-seq',
      result: { status: 'aborted', reason: 'cancelled' },
    });
    expect(recent[0]?.steps.map((step) => `${step.index}:${step.status}`)).toEqual([
      '0:started', '0:completed', '1:skipped',
    ]);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('跨源接管取消可显式传原因与 detail，回执与活动结果一致', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    const { result } = setup(bridge);
    await act(async () => {
      emit({
        requestId: 'takeover-quiet',
        command: {
          kind: 'sequence',
          items: [
            { atMs: 0, directive: { kind: 'say', text: '继续演' } },
            { atMs: 1_000, directive: { kind: 'lighting', preset: 'warm' } },
          ],
          totalMs: 5_000,
        },
      });
      await flush();
    });
    await act(async () => {
      result.current('quiet', '安静模式开启');
      await flush();
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'takeover-quiet', status: 'aborted', reason: 'quiet', detail: '安静模式开启',
    }));
  });

  it('sit 等待中进入 quiet：最终回执保留 quiet，并完成 standUp', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { rerender, options, controllerRef } = setup(bridge);
    await act(async () => {
      emit({ requestId: 'sit-quiet', command: { kind: 'prop', prop: 'chair', action: 'sit' } });
      await flush();
    });
    options.quiet = true;
    await act(async () => { rerender(); });
    await waitFor(() => {
      expect(report).toHaveBeenCalledWith(expect.objectContaining({
        requestId: 'sit-quiet', status: 'aborted', reason: 'quiet',
      }));
    }, { timeout: 2_000 });
    expect(controllerRef.current.sitAtProp).toHaveBeenCalledWith('chair');
    expect(controllerRef.current.standUp).toHaveBeenCalled();
  });

  it('执行器抛错也回 rejected，不留下永久 pending', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { controllerRef } = setup(bridge);
    controllerRef.current.playScriptMotion.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await act(async () => {
      emit({ requestId: 'throws', command: { kind: 'motion', id: 'motion.wave' } });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'throws', status: 'rejected', reason: 'unsupported_avatar', detail: '指令执行异常',
    }));
  });
});
