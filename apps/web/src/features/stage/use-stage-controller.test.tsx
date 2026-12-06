// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStageController } from './use-stage-controller';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));
vi.mock('@/components/common/toast', () => ({
  useToast: () => ({ info: vi.fn(), success: vi.fn(), error: vi.fn() }),
}));

function setup() {
  return renderHook(() => useStageController('script'));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('舞台发言者与焦点分离（B-125）', () => {
  it('焦点切到旁听席不会复活旧台词口型', () => {
    const { result } = setup();
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'old', seq: 1, ttlMs: 60_000,
    }));
    expect(result.current.speakingSlot).toBe('left');

    act(() => result.current.applyDirection({ t: 'focus', slot: 'right' }));
    expect(result.current.focus).toBe('right');
    expect(result.current.speakingSlot).toBe('left');
    expect(result.current.levelReader('left')()).toBeGreaterThan(0);
    expect(result.current.levelReader('right')()).toBe(0);
  });

  it('ttl 到期清空口型与发言者，后续切焦点不再开口', () => {
    const { result } = setup();
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'old', seq: 1, ttlMs: 1_000,
    }));
    act(() => vi.advanceTimersByTime(1_100));
    expect(result.current.speech.left).toBeNull();
    expect(result.current.speakingSlot).toBeNull();
    expect(result.current.levelReader('left')()).toBe(0);

    act(() => result.current.applyDirection({ t: 'focus', slot: 'left' }));
    expect(result.current.speakingSlot).toBeNull();
    expect(result.current.levelReader('left')()).toBe(0);
  });

  it('新台词取代旧席；旧台词的延迟清理不会误清新句', () => {
    const { result } = setup();
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'old', seq: 1, ttlMs: 1_000,
    }));
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'right', text: 'new', seq: 2, ttlMs: 5_000,
    }));
    expect(result.current.speech.left).toBeNull();
    expect(result.current.speech.right).toBe('new');
    expect(result.current.speakingSlot).toBe('right');

    act(() => result.current.clearSpeech('left', 'old'));
    expect(result.current.speech.right).toBe('new');
    expect(result.current.speakingSlot).toBe('right');

    act(() => vi.advanceTimersByTime(1_100));
    expect(result.current.speech.right).toBe('new');
    expect(result.current.speakingSlot).toBe('right');
  });

  it('clearSpeech() 清全部并停止发言；cast 重置同样生效', () => {
    const { result } = setup();
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'old', seq: 1, ttlMs: 60_000,
    }));
    act(() => result.current.clearSpeech());
    expect(Object.values(result.current.speech).every((v) => v === null)).toBe(true);
    expect(result.current.speakingSlot).toBeNull();
  });
});
