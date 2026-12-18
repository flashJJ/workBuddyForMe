// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { useInteractionIntentCoordinator } from '../use-intent-coordinator';

describe('useInteractionIntentCoordinator 共享 petSession', () => {
  it('换模型与卸载释放 interaction claims，不触碰其他 owner', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.submit({
      id: 'script-subtitle', owner: 'pet-script:a1', channel: 'subtitle', key: 'subtitle',
      at: 0, priority: 15,
    }, { runWriter: false });
    const { result, rerender, unmount } = renderHook(
      ({ modelId }: { modelId: string }) => useInteractionIntentCoordinator(modelId, runtime),
      { initialProps: { modelId: 'vrm1' } },
    );
    act(() => {
      result.current.dispatch(
        { kind: 'touch', region: 'head', gesture: 'tap' },
        [{ type: 'controller.tap' }],
        vi.fn(),
      );
    });
    expect(runtime.getSnapshot().claims.map((claim) => claim.key).sort()).toEqual([
      'body:upperBody', 'subtitle',
    ]);

    rerender({ modelId: 'vrm2' });
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    act(() => {
      result.current.dispatch(
        { kind: 'touch', region: 'head', gesture: 'tap' },
        [{ type: 'controller.tap' }],
        vi.fn(),
      );
    });
    expect(runtime.getSnapshot().claims).toHaveLength(2);
    unmount();
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
  });

  it('StrictMode 下换模型与卸载仍只释放本协调器 claims，并可继续互动', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.submit({
      id: 'script-subtitle', owner: 'pet-script:a1', channel: 'subtitle', key: 'subtitle',
      at: 0, priority: 15,
    }, { runWriter: false });
    const { result, rerender, unmount } = renderHook(
      ({ modelId }: { modelId: string }) => useInteractionIntentCoordinator(modelId, runtime),
      { initialProps: { modelId: 'vrm1' }, wrapper: StrictMode },
    );
    act(() => {
      result.current.dispatch(
        { kind: 'touch', region: 'head', gesture: 'tap' },
        [{ type: 'controller.tap' }],
        vi.fn(),
      );
    });
    expect(runtime.getSnapshot().claims.map((claim) => claim.key).sort()).toEqual([
      'body:upperBody', 'subtitle',
    ]);

    rerender({ modelId: 'vrm2' });
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    act(() => {
      result.current.dispatch(
        { kind: 'touch', region: 'head', gesture: 'tap' },
        [{ type: 'controller.tap' }],
        vi.fn(),
      );
    });
    expect(runtime.getSnapshot().claims).toHaveLength(2);
    unmount();
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
  });
});
