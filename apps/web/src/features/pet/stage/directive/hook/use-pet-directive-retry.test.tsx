// @vitest-environment jsdom
import { act, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { petPerformanceReceiptSchema } from '@wbfm/shared/schemas';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';
import type { PetDirectiveDebugApi } from '../runtime/debug';

describe('U1-3 timeout attempt retry', () => {
  it('旧 attempt 的道具 Promise 未退出时，同 root 新 attempt 可接管且旧回执被丢弃', async () => {
    const { bridge, report, emit, emitCancel } = fakeBridge();
    const { controllerRef } = setup(bridge);
    let resolveOldAttach: ((attached: boolean) => void) | undefined;
    controllerRef.current.attachProp
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        resolveOldAttach = resolve;
      }))
      .mockResolvedValueOnce(true);

    await act(async () => {
      emit({
        requestId: 'a1', rootRequestId: 'same-root',
        command: { kind: 'prop', prop: 'teacup', action: 'attach' },
      });
      await flush();
    });
    expect(controllerRef.current.attachProp).toHaveBeenCalledTimes(1);

    await act(async () => {
      // 模拟主进程超时后同一 root 的新 attempt，且旧取消通知尚未到达。
      emit({
        requestId: 'a2', rootRequestId: 'same-root',
        command: { kind: 'prop', prop: 'teacup', action: 'attach' },
      });
      await flush();
    });
    // 迟到的旧 wire 取消不得误停 a2。
    await act(async () => {
      emitCancel('a1');
      await flush();
    });

    await waitFor(() => {
      expect(report).toHaveBeenCalledWith(expect.objectContaining({
        requestId: 'a2', status: 'completed', ok: true,
      }));
    });
    expect(report).not.toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'a2', reason: 'busy',
    }));
    expect(controllerRef.current.attachProp).toHaveBeenCalledTimes(2);

    const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };
    const recentWireIds = () => debugWindow.__petDirectiveDebug?.snapshot().recent.map((item) => item.wireRequestId);
    expect(recentWireIds()).toEqual(['a2']); // a1 被提前取代，不能留下 result:null 的半成品

    await act(async () => {
      resolveOldAttach?.(true);
      await flush();
    });
    await flush();
    expect(recentWireIds()).toEqual(['a2']);
    // 旧活动已被新 attempt 取代并 settle，迟到 Promise 不再发第二次回执。
    expect(report.mock.calls.some(([receipt]) => receipt.requestId === 'a1')).toBe(false);
    // 旧 Promise 晚到后不得再次提交道具计划；新 attempt 的完成回执也只能一次。
    expect(controllerRef.current.syncStageProps).toHaveBeenCalledTimes(1);
    expect(report.mock.calls.filter(([receipt]) => receipt.requestId === 'a2')).toHaveLength(1);
  });

  it('超长非法 ID 的拒绝回执仍满足 receipt schema', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({ requestId: 'x'.repeat(65), command: { kind: 'dance' } });
      await flush();
    });
    const receipt = report.mock.calls[0]?.[0];
    expect(receipt.requestId).toBe('unknown');
    expect(petPerformanceReceiptSchema.safeParse(receipt).success).toBe(true);
  });
});
