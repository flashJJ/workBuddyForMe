// @vitest-environment jsdom
'use client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { REUNION_STORAGE_KEY } from '@wbfm/shared/constants';
import type { Conversation } from '@wbfm/shared/types';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import {
  PET_REUNION_FLASH_MS, PET_REUNION_LINE_MS, usePetReunionGreeting,
  type PetReunionGreetingOptions,
} from '../use-pet-reunion-greeting';

const NOW = Date.UTC(2026, 9, 12, 12, 0, 0);
const HOUR = 3600_000;

let conversations: Conversation[] = [];
let isSuccess = true;

vi.mock('@/lib/hooks/chat', () => ({
  useConversations: () => ({ data: conversations, isSuccess }),
}));

function makeConversation(lastMessageAt: number): Conversation {
  return {
    id: 'c1', assistantId: 'a1', title: 't',
    lastMessageAt: new Date(lastMessageAt).toISOString(),
    summary: null, summaryTurns: 0, modelId: null, createdAt: '', updatedAt: '',
  };
}

function setup(enabled = true): {
  options: PetReunionGreetingOptions;
  session: ReturnType<typeof createPerformanceSessionRuntime>;
  flash: ReturnType<typeof vi.fn>;
  showLine: ReturnType<typeof vi.fn>;
  clearLine: ReturnType<typeof vi.fn>;
} {
  const session = createPerformanceSessionRuntime({ scope: 'pet' });
  const flash = vi.fn();
  const showLine = vi.fn();
  const clearLine = vi.fn();
  return {
    options: {
      enabled, session, controllerRef: { current: { flashExpression: flash } },
      showLine, clearLine, t: (key) => String(key), now: () => NOW, random: () => 0,
    },
    session, flash, showLine, clearLine,
  };
}

describe('v7.71 U2-1 PetStage 重逢接入统一会话', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    conversations = [makeConversation(NOW - 25 * HOUR)];
    isSuccess = true;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('久别时经 petSession claim face/subtitle 并显示台词与表情，到期精确释放', () => {
    const { options, session, flash, showLine } = setup();
    renderHook(() => usePetReunionGreeting(options));
    expect(showLine).toHaveBeenCalledOnce();
    expect(showLine.mock.calls[0]![1]).toBe(PET_REUNION_LINE_MS);
    expect(flash).toHaveBeenCalledWith('sadness', PET_REUNION_FLASH_MS, 2);
    const claims = session.getSnapshot().claims;
    expect(claims).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'face', owner: 'pet-reunion' }),
      expect.objectContaining({ key: 'subtitle', owner: 'pet-reunion' }),
    ]));
    act(() => { vi.advanceTimersByTime(PET_REUNION_LINE_MS); });
    expect(session.getSnapshot().claims).toEqual([]);
  });

  it('unmount 立即释放仍占用的 face/subtitle claim', () => {
    const { options, session } = setup();
    const hook = renderHook(() => usePetReunionGreeting(options));
    expect(session.getSnapshot().claims).toHaveLength(2);
    hook.unmount();
    expect(session.getSnapshot().claims).toEqual([]);
  });

  it('已有脚本占用 face 时整单拒绝，不显示也不产生 subtitle 残留', () => {
    const { options, session, flash, showLine } = setup();
    session.submit({
      id: 'script-face', owner: 'pet-script:play-1', channel: 'face', key: 'face', at: 0, priority: 15,
    }, { runWriter: false });
    renderHook(() => usePetReunionGreeting(options));
    expect(showLine).not.toHaveBeenCalled();
    expect(flash).not.toHaveBeenCalled();
    const claims = session.getSnapshot().claims;
    expect(claims.find((claim) => claim.key === 'face')?.owner).toBe('pet-script:play-1');
    expect(claims.find((claim) => claim.key === 'subtitle')).toBeUndefined();
  });

  it('subtitle 被占用时回滚已受理的 face claim，不半写', () => {
    const { options, session, flash, showLine } = setup();
    session.submit({
      id: 'script-subtitle', owner: 'pet-script:play-1', channel: 'subtitle', key: 'subtitle', at: 0, priority: 15,
    }, { runWriter: false });
    renderHook(() => usePetReunionGreeting(options));
    expect(showLine).not.toHaveBeenCalled();
    expect(flash).not.toHaveBeenCalled();
    const claims = session.getSnapshot().claims;
    expect(claims.some((claim) => claim.owner === 'pet-reunion')).toBe(false);
    expect(claims.find((claim) => claim.key === 'subtitle')?.owner).toBe('pet-script:play-1');
  });

  it('门控关闭时不问候也不写久别基线；恢复 enabled 后再判定', () => {
    const { options, flash, showLine } = setup(false);
    const hook = renderHook((value: PetReunionGreetingOptions) => usePetReunionGreeting(value), {
      initialProps: options,
    });
    expect(showLine).not.toHaveBeenCalled();
    expect(flash).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(REUNION_STORAGE_KEY)).toBeNull();
    hook.rerender({ ...options, enabled: true });
    expect(showLine).toHaveBeenCalledOnce();
    expect(flash).toHaveBeenCalledOnce();
  });

  it('活跃问候遇到门控关闭或 cancel 时立即释放 claims、清定时器并清空台词', () => {
    const { options, session, clearLine } = setup();
    options.clearLine = clearLine;
    const hook = renderHook((value: PetReunionGreetingOptions) => usePetReunionGreeting(value), {
      initialProps: options,
    });
    expect(session.getSnapshot().claims).toHaveLength(2);
    act(() => { hook.rerender({ ...options, enabled: false }); });
    expect(session.getSnapshot().claims).toEqual([]);
    expect(clearLine).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(PET_REUNION_LINE_MS); });
    expect(clearLine).toHaveBeenCalledTimes(1);
    window.localStorage.clear();
    act(() => { hook.rerender({ ...options, enabled: true }); });
    expect(session.getSnapshot().claims).toHaveLength(2);
    act(() => { hook.result.current.cancel(); });
    expect(session.getSnapshot().claims).toEqual([]);
    expect(clearLine).toHaveBeenCalledTimes(2);
  });
});
