// @vitest-environment jsdom
import { act, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';

describe('U1-3 cancellation outcome regressions', () => {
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
