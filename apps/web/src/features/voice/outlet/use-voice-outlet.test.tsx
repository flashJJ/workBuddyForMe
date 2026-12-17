// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WbfmVoiceBridge } from '@wbfm/shared/pet';
import { useVoiceOutlet } from './use-voice-outlet';

afterEach(() => {
  delete window.wbfm?.voice;
  vi.clearAllMocks();
});

describe('v7.71 U6-1：语音出口租约代际', () => {
  it('claim 后迟到的旧 getState 快照不覆盖新 owner；卸载 release 携带当前 epoch', async () => {
    let resolveState!: (value: { ownerId: 'main'; epoch: number }) => void;
    const release = vi.fn(async () => undefined);
    const bridge: WbfmVoiceBridge = {
      claim: vi.fn(async () => ({ granted: true, ownerId: 'stage' as const, epoch: 2 })),
      release,
      getState: vi.fn(() => new Promise<{ ownerId: 'main'; epoch: number }>((resolve) => {
        resolveState = resolve;
      })),
      onOwner: vi.fn(() => () => undefined),
    };
    window.wbfm = { ...window.wbfm, voice: bridge };
    const { result, unmount } = renderHook(() => useVoiceOutlet('stage'));

    await act(async () => {
      await result.current.claim('send');
    });
    expect(result.current.isOwner).toBe(true);

    await act(async () => {
      resolveState({ ownerId: 'main', epoch: 0 });
      await Promise.resolve();
    });
    expect(result.current.isOwner).toBe(true);
    expect(result.current.epoch).toBe(2);

    unmount();
    expect(release).toHaveBeenCalledWith(expect.objectContaining({ epoch: 2 }));
  });

  it('onOwner 新 epoch 生效后，更旧的快照与事件均被忽略', async () => {
    let ownerCb: ((event: { ownerId: 'main' | 'pet-chat' | 'stage'; epoch: number; state: 'granted' | 'revoked' | 'released' }) => void) | null = null;
    const bridge: WbfmVoiceBridge = {
      claim: vi.fn(),
      release: vi.fn(async () => undefined),
      getState: vi.fn(async () => ({ ownerId: 'main' as const, epoch: 4 })),
      onOwner: vi.fn((cb) => {
        ownerCb = cb;
        return () => undefined;
      }),
    };
    window.wbfm = { ...window.wbfm, voice: bridge };
    const { result } = renderHook(() => useVoiceOutlet('pet-chat'));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.isOwner).toBe(false);

    act(() => ownerCb?.({ ownerId: 'pet-chat', epoch: 5, state: 'granted' }));
    expect(result.current.isOwner).toBe(true);
    expect(result.current.epoch).toBe(5);

    act(() => ownerCb?.({ ownerId: 'main', epoch: 3, state: 'revoked' }));
    expect(result.current.isOwner).toBe(true);
    expect(result.current.epoch).toBe(5);
  });
});
