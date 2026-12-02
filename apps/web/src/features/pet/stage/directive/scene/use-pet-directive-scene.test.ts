// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPetCapabilityManifest } from '../../../capabilities/manifest';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';

describe('v6.4 M4：场戏指令', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('内联 beats 拒绝并给出 inline detail', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({
        requestId: 'scene-inline',
        command: {
          kind: 'scene',
          beats: [{ at: 0, cue: { kind: 'motion', motion: 'wave' } }],
        },
      });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'scene-inline',
        status: 'rejected',
        reason: 'unsupported_avatar',
        detail: 'inline-scene-unsupported',
      }),
    );
  });

  it('未知 sceneId 回 unknown_capability + missing', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({ requestId: 'scene-unknown', command: { kind: 'scene', sceneId: 'scene.none' } });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 'scene-unknown',
        reason: 'unknown_capability',
        missing: [{ kind: 'scene', id: 'scene.none' }],
      }),
    );
  });

  it('超出 30s 的场戏回 budget_exceeded', async () => {
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    await act(async () => {
      emit({
        requestId: 'scene-long',
        command: { kind: 'scene', sceneId: 'show.dialogue.sample' },
      });
      await flush();
    });
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'scene-long', reason: 'budget_exceeded' }),
    );
  });

  it('清单内场戏执行完回 completed，且可带 skipped 诊断', async () => {
    vi.useFakeTimers();
    const { bridge, report, emit } = fakeBridge();
    setup(bridge);
    const sceneId = getPetCapabilityManifest().scenes[0]!.id;
    await act(async () => {
      emit({ requestId: 'scene-ok', command: { kind: 'scene', sceneId } });
      await flush();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
    });
    const receipt = report.mock.calls.at(-1)?.[0] as { status?: string; skipped?: unknown } | undefined;
    expect(receipt?.status).toBe('completed');
    if (receipt?.skipped) {
      expect(receipt.skipped).toEqual(
        expect.objectContaining({
          kinds: expect.any(Array),
          actors: expect.any(Array),
        }),
      );
    }
  });
});
