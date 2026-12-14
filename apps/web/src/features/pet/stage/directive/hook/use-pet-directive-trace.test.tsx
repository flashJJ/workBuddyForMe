// @vitest-environment jsdom
import { act, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';
import type { PetDirectiveDebugApi } from '../runtime/debug';

describe('U2-2 directive trace lifecycle', () => {
  it('父失败先回执时，recent 等并发在途步骤退出后只关闭一次', async () => {
    const { bridge, report, emit } = fakeBridge();
    const { controllerRef, setLightingPreset } = setup(bridge);
    let releaseAttach!: (attached: boolean) => void;
    controllerRef.current.attachProp.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      releaseAttach = resolve;
    }));
    setLightingPreset.mockImplementationOnce(() => { throw new Error('lighting offline'); });

    await act(async () => {
      emit({
        requestId: 'trace-parallel',
        command: {
          kind: 'sequence',
          items: [
            { atMs: 0, directive: { kind: 'prop', prop: 'teacup', action: 'attach' } },
            { atMs: 1, directive: { kind: 'lighting', preset: 'warm' } },
          ],
        },
      });
      await flush();
    });
    await waitFor(() => {
      expect(report).toHaveBeenCalledWith(expect.objectContaining({
        requestId: 'trace-parallel', status: 'rejected', reason: 'unsupported_avatar',
      }));
    });

    const debugWindow = window as Window & { __petDirectiveDebug?: PetDirectiveDebugApi };
    expect(debugWindow.__petDirectiveDebug?.snapshot().recent).toEqual([]);

    await act(async () => {
      releaseAttach(true);
      await flush();
    });
    await waitFor(() => {
      expect(debugWindow.__petDirectiveDebug?.snapshot().recent).toHaveLength(1);
    });
    const recent = debugWindow.__petDirectiveDebug?.snapshot().recent[0];
    expect(recent).toMatchObject({
      requestId: 'trace-parallel', wireRequestId: 'trace-parallel', settled: true,
      result: { status: 'rejected', reason: 'unsupported_avatar' },
    });
    expect(recent?.steps.map((step) => `${step.index}:${step.status}`)).toEqual([
      '0:started', '1:started', '1:failed', '0:completed',
    ]);
    expect(recent?.steps.map((step) => [step.index, step.intent])).toEqual(expect.arrayContaining([
      [0, { intentId: 'pet-intent:trace-parallel:step:0', channels: ['prop'] }],
      [1, { intentId: 'pet-intent:trace-parallel:step:1', channels: ['lighting'] }],
    ]));
    expect(report).toHaveBeenCalledTimes(1);
  });
});
