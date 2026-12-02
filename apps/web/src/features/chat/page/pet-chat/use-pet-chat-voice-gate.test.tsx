// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { PetChatWindowState, WbfmPetChatWindowBridge } from '@wbfm/shared/pet';
import {
  PET_CHAT_UNFOCUS_DEGRADE_MS,
  usePetChatVoiceGate,
} from './use-pet-chat-voice-gate';

const STATE: PetChatWindowState = {
  version: 2,
  bounds: { x: 0, y: 0, width: 420, height: 640 },
  pinned: false,
  muted: false,
  openOnLaunch: false,
};

function createBridge(initial: PetChatWindowState = STATE) {
  let state = { ...initial };
  const bridge: WbfmPetChatWindowBridge = {
    open: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
    minimize: vi.fn(),
    focusMain: vi.fn(),
    getState: vi.fn(async () => state),
    setPinned: vi.fn(async (pinned: boolean) => (state = { ...state, pinned })),
    setMuted: vi.fn(async (muted: boolean) => (state = { ...state, muted })),
    resetPosition: vi.fn(async () => state),
  };
  return bridge;
}

beforeEach(() => {
  window.wbfm = { petChatWindow: createBridge() };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('v6.5 M3：私聊窗语音门控', () => {
  it('主窗（enabled=false）不读取窗口状态，只看全局安静', () => {
    const bridge = createBridge({ ...STATE, muted: true });
    window.wbfm = { petChatWindow: bridge };
    const { result } = renderHook(() =>
      usePetChatVoiceGate({ enabled: false, quiet: false }),
    );
    expect(result.current.gate.suppressedBy).toBeNull();
    expect(result.current.muted).toBe(false);
    expect(bridge.getState).not.toHaveBeenCalled();
  });

  it('私聊窗挂载后同步落盘的静音状态', async () => {
    const bridge = createBridge({ ...STATE, muted: true });
    window.wbfm = { petChatWindow: bridge };
    const { result } = renderHook(() => usePetChatVoiceGate({ enabled: true, quiet: false }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.muted).toBe(true);
    expect(result.current.gate.suppressedBy).toBe('muted');
    expect(result.current.gate.ttsAllowed).toBe(false);
  });

  it('切换静音：开启时先停播再落盘，关闭后恢复', async () => {
    const onMuted = vi.fn();
    const bridge = createBridge();
    window.wbfm = { petChatWindow: bridge };
    const { result } = renderHook(() =>
      usePetChatVoiceGate({ enabled: true, quiet: false, onMuted }),
    );
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.setMuted(true);
    });
    expect(onMuted).toHaveBeenCalledTimes(1);
    expect(result.current.muted).toBe(true);
    expect(bridge.setMuted).toHaveBeenCalledWith(true);
    expect(result.current.gate.proactiveAllowed).toBe(false);

    await act(async () => {
      await result.current.setMuted(false);
    });
    expect(onMuted).toHaveBeenCalledTimes(1);
    expect(result.current.gate.proactiveAllowed).toBe(true);
  });

  it('安静优先于窗口静音', async () => {
    const { result } = renderHook(() =>
      usePetChatVoiceGate({ enabled: true, quiet: true, onMuted: vi.fn() }),
    );
    await act(async () => {
      await result.current.setMuted(true);
    });
    expect(result.current.gate.suppressedBy).toBe('quiet');
  });

  it('失焦满 10 分钟只暂停主动搭话；聚焦立即恢复', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { result } = renderHook(() => usePetChatVoiceGate({ enabled: true, quiet: false }));

    act(() => {
      vi.advanceTimersByTime(PET_CHAT_UNFOCUS_DEGRADE_MS - 1);
    });
    expect(result.current.gate.suppressedBy).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.gate.suppressedBy).toBe('unfocused');
    expect(result.current.gate.ttsAllowed).toBe(true);
    expect(result.current.gate.proactiveAllowed).toBe(false);

    act(() => {
      vi.mocked(document.hasFocus).mockReturnValue(true);
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current.gate.suppressedBy).toBeNull();
  });

  it('失焦期间有输入会重新计时', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { result } = renderHook(() => usePetChatVoiceGate({ enabled: true, quiet: false }));

    act(() => {
      vi.advanceTimersByTime(PET_CHAT_UNFOCUS_DEGRADE_MS - 60_000);
      window.dispatchEvent(new Event('pointerdown'));
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.gate.suppressedBy).toBeNull();

    act(() => {
      vi.advanceTimersByTime(PET_CHAT_UNFOCUS_DEGRADE_MS);
    });
    expect(result.current.gate.suppressedBy).toBe('unfocused');
  });
});
