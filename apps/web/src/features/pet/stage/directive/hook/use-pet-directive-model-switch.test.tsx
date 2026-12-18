// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { StrictMode } from 'react';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';

describe('usePetDirective model switch cancellation', () => {
  afterEach(() => vi.restoreAllMocks());

  it('换模型会中止进行中的 VRMA 活动并回执 aborted/cancelled', async () => {
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge);
    const options = harness.options as typeof harness.options & { modelId?: string };
    const playVrmaDirective = vi.fn<(
      id: string, key: string, opts?: { signal?: AbortSignal },
    ) => Promise<{ ok: true } | { ok: false; reason: string; detail: string }>>(
      (_id, _key, opts) => new Promise((resolve) => {
        opts?.signal?.addEventListener('abort', () => resolve({
          ok: false, reason: 'cancelled', detail: 'aborted',
        }), { once: true });
      }),
    );
    const stopVrmaDirective = vi.fn(() => true);
    Object.assign(harness.controllerRef.current, { playVrmaDirective, stopVrmaDirective });
    options.modelId = 'vrm:model-a';
    harness.rerender();
    await act(async () => {
      bridge.emit({
        requestId: 'wire-model-switch',
        rootRequestId: 'root-model-switch',
        command: { kind: 'motion', id: 'vrma:wave', loop: false },
      });
      await flush();
    });
    expect(playVrmaDirective).toHaveBeenCalledTimes(1);
    expect(bridge.report).not.toHaveBeenCalled();

    options.modelId = 'vrm:model-b';
    harness.rerender();
    await act(async () => { await flush(); });
    expect(stopVrmaDirective).toHaveBeenCalledTimes(1);
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-model-switch', status: 'aborted', ok: false,
      reason: 'cancelled', detail: '切换模型',
    }));
    harness.unmount();
  });

  it('换模型会停止已完成 loop 并释放保留的取消路由；未换模型不误停', async () => {
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge);
    const options = harness.options as typeof harness.options & { modelId?: string };
    const playVrmaDirective = vi.fn<(
      id: string, key: string, opts?: { signal?: AbortSignal },
    ) => Promise<{ ok: true }>>(async () => ({ ok: true as const }));
    const stopVrmaDirective = vi.fn(() => true);
    Object.assign(harness.controllerRef.current, { playVrmaDirective, stopVrmaDirective });
    options.modelId = 'vrm:model-a';
    harness.rerender();
    await act(async () => {
      bridge.emit({
        requestId: 'wire-loop-switch',
        rootRequestId: 'root-loop-switch',
        command: { kind: 'motion', id: 'vrma:wave', loop: true },
      });
      await flush();
    });
    const requestKey = playVrmaDirective.mock.calls[0]?.[1] as string;
    expect(stopVrmaDirective).not.toHaveBeenCalled();

    options.modelId = 'vrm:model-b';
    harness.rerender();
    await act(async () => { await flush(); });
    expect(stopVrmaDirective).toHaveBeenCalledWith(requestKey);
    bridge.emitCancel('wire-loop-switch');
    expect(stopVrmaDirective).toHaveBeenCalledTimes(1);
    harness.unmount();
  });

  it('StrictMode 下换模型只取消一次并回执一次 aborted/cancelled', async () => {
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge, {}, undefined, StrictMode);
    const options = harness.options as typeof harness.options & { modelId?: string };
    const playVrmaDirective = vi.fn<(
      id: string, key: string, opts?: { signal?: AbortSignal },
    ) => Promise<{ ok: true } | { ok: false; reason: string; detail: string }>>(
      (_id, _key, opts) => new Promise((resolve) => {
        opts?.signal?.addEventListener('abort', () => resolve({
          ok: false, reason: 'cancelled', detail: 'aborted',
        }), { once: true });
      }),
    );
    const stopVrmaDirective = vi.fn(() => true);
    Object.assign(harness.controllerRef.current, { playVrmaDirective, stopVrmaDirective });
    options.modelId = 'vrm:model-a';
    harness.rerender();
    await act(async () => {
      bridge.emit({
        requestId: 'wire-strict-switch',
        rootRequestId: 'root-strict-switch',
        command: { kind: 'motion', id: 'vrma:wave', loop: false },
      });
      await flush();
    });
    expect(playVrmaDirective).toHaveBeenCalledTimes(1);

    options.modelId = 'vrm:model-b';
    harness.rerender();
    await act(async () => { await flush(); });
    expect(stopVrmaDirective).toHaveBeenCalledTimes(1);
    expect(bridge.report).toHaveBeenCalledTimes(1);
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-strict-switch', status: 'aborted', ok: false,
      reason: 'cancelled', detail: '切换模型',
    }));
    harness.unmount();
  });
});
