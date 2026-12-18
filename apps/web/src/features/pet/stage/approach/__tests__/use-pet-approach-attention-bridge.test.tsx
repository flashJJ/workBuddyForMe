// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PetApproachEvent, WbfmPetBridge } from '@wbfm/shared/pet';
import { usePetApproachAttention } from '../use-pet-approach-attention';
import { displayRef, startApproach } from './approach-fixtures';

function makeEvent(
  snapshot: unknown, decision: unknown, generation = 1,
  origin: PetApproachEvent['origin'] = 'user-request',
): PetApproachEvent {
  return {
    windowGeneration: 3, geometryVersion: 7, generation, origin,
    display: { ...displayRef },
    snapshot: snapshot as PetApproachEvent['snapshot'],
    decision: decision as PetApproachEvent['decision'],
  };
}

function installBridge(overrides: Partial<WbfmPetBridge> = {}) {
  let listener: ((event: unknown) => void) | null = null;
  const unsubscribe = vi.fn();
  const bridge = {
    onApproachEvent: vi.fn((cb: (event: unknown) => void) => {
      listener = cb;
      return () => { listener = null; unsubscribe(); };
    }),
    getApproachEvent: vi.fn(async () => null),
    ...overrides,
  };
  (window as unknown as { wbfm?: { pet?: unknown } }).wbfm = { pet: bridge };
  return {
    bridge, emit: (event: unknown) => { listener?.(event); }, unsubscribe,
    listenerCount: () => (listener ? 1 : 0),
  };
}

afterEach(() => {
  delete (window as unknown as { wbfm?: unknown }).wbfm;
});

describe('v7.9 usePetApproachAttention 主进程 approach 事件订阅', () => {
  it('只读快照驱动 attentionTarget；非法事件丢弃；停止事件清空', () => {
    const kit = installBridge();
    const clock = { now: 1200 };
    const { result, unmount } = renderHook(() =>
      usePetApproachAttention({ modelId: 'haru', now: () => clock.now }));
    expect(result.current.attentionTarget).toBeNull();
    expect(kit.bridge.onApproachEvent).toHaveBeenCalledTimes(1);

    const { controller, decision, snapshot } = startApproach();
    act(() => { kit.emit(makeEvent(snapshot, decision, 1)); });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.generation).toBe(1);
    expect(result.current.attentionTarget).toMatchObject({
      kind: 'screen-rect', generation: 1, rect: { x: 600, y: 300, width: 120, height: 80 },
    });

    act(() => { kit.emit({ ...makeEvent(snapshot, decision, 2), geometryVersion: 99 }); });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).toMatchObject({ generation: 1 });

    controller.cancel('done');
    act(() => { kit.emit(makeEvent(controller.snapshot(), null, 3)); });
    expect(result.current.phase).toBe('stopped');
    expect(result.current.attentionTarget).toBeNull();
    unmount();
    expect(kit.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('远端会话下取消/确认/睡眠/卸载转发主进程控制，本地 rejected 不清空远端状态', () => {
    const controlApproach = vi.fn(async () => true);
    const kit = installBridge({ controlApproach });
    const { result, rerender, unmount } = renderHook(
      (props: { sleeping: boolean }) => usePetApproachAttention({
        modelId: 'haru', sleeping: props.sleeping, now: () => 1200,
      }),
      { initialProps: { sleeping: false } },
    );
    const { decision, snapshot } = startApproach();
    act(() => { kit.emit(makeEvent(snapshot, decision, 1)); });
    expect(result.current.phase).toBe('approaching');

    act(() => { result.current.cancel('user-cancelled'); });
    expect(controlApproach).toHaveBeenCalledWith({ action: 'cancel', reason: 'user-cancelled' });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.attentionTarget).not.toBeNull();

    act(() => { result.current.confirmArrival(); });
    expect(controlApproach).toHaveBeenCalledWith({ action: 'confirm' });

    rerender({ sleeping: true });
    expect(controlApproach).toHaveBeenCalledWith({ action: 'pause', reason: 'sleeping' });

    unmount();
    expect(controlApproach).toHaveBeenCalledWith({ action: 'cancel', reason: 'unmounted' });
  });

  it('挂载时拉取当前快照（迟到渲染）；modelId 切换重置远端状态', async () => {
    const { snapshot, decision } = startApproach();
    const current = makeEvent(snapshot, decision, 5);
    const kit = installBridge({
      getApproachEvent: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(null),
    });
    const clock = { now: 1200 };
    const { result, rerender } = renderHook(
      (props: { modelId: string }) => usePetApproachAttention({ modelId: props.modelId, now: () => clock.now }),
      { initialProps: { modelId: 'haru' } },
    );
    await waitFor(() => {
      expect(result.current.attentionTarget).not.toBeNull();
    });
    expect(result.current.generation).toBe(5);
    expect(result.current.phase).toBe('approaching');

    rerender({ modelId: 'vrm:other' });
    expect(result.current.attentionTarget).toBeNull();
    expect(result.current.phase).toBe('idle');
    expect(kit.listenerCount()).toBe(1);
  });

  it('多义候选：合法候选随事件暴露并按当前时钟过滤过期；非法候选整事件丢弃', () => {
    const kit = installBridge();
    const clock = { now: 1200 };
    const { result, unmount } = renderHook(() =>
      usePetApproachAttention({ modelId: 'haru', now: () => clock.now }));
    const { decision, snapshot } = startApproach();
    const primary = snapshot.target!;
    const candidateTarget = {
      ...primary, targetId: 'target-a', observationGeneration: primary.observationGeneration,
      verificationState: 'needs_confirmation', actionable: false, confidence: 0.4,
      expiresAt: 4_800,
      providerIdentity: { ...primary.providerIdentity, provider: 'uia', uiaPath: 'window/button-a' },
      targetRect: { ...primary.targetRect!, x: 700, y: 320, width: 100, height: 60 },
    } as NonNullable<typeof primary>;
    const candidate = { candidateId: 'c1', labelSummary: '按钮 A', confidence: 0.4, target: candidateTarget };
    const withCandidates = (candidates: unknown) => ({ ...makeEvent(snapshot, decision, 1), candidates });
    act(() => { kit.emit(withCandidates([candidate])); });
    expect(result.current.candidates.map((item) => item.candidateId)).toEqual(['c1']);
    expect(result.current.snapshot.target?.targetId).toBe('target-1');
    expect(result.current.candidates[0]?.target.actionable).toBe(false);

    act(() => { kit.emit(withCandidates([{ ...candidate, target: { ...candidateTarget, actionable: true, verificationState: 'verified' } }])); });
    expect(result.current.candidates.map((item) => item.candidateId)).toEqual(['c1']);

    clock.now = 4_900;
    act(() => { kit.emit(withCandidates([candidate])); });
    expect(result.current.candidates).toEqual([]);
    expect(result.current.phase).toBe('approaching');
    unmount();
  });

  it('origin：旧事件缺省回落 user-request；background 事件透传并在停止后保持', () => {
    const kit = installBridge();
    const { result, unmount } = renderHook(() =>
      usePetApproachAttention({ modelId: 'haru', now: () => 1200 }));
    expect(result.current.origin).toBe('user-request');
    const { controller, decision, snapshot } = startApproach();
    const legacy = { ...makeEvent(snapshot, decision, 1) } as Record<string, unknown>;
    delete legacy.origin;
    act(() => { kit.emit(legacy); });
    expect(result.current.phase).toBe('approaching');
    expect(result.current.origin).toBe('user-request');

    act(() => { kit.emit(makeEvent(snapshot, decision, 2, 'background')); });
    expect(result.current.origin).toBe('background');

    controller.cancel('done');
    act(() => { kit.emit(makeEvent(controller.snapshot(), null, 3, 'background')); });
    expect(result.current.phase).toBe('stopped');
    expect(result.current.origin).toBe('background');
    unmount();
  });
});
