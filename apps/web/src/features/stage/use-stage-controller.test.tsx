// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStageController } from './use-stage-controller';
import { useStageSpeech } from './voice/use-stage-speech';
import { StageActor } from './stage-actor';
import { useStageTarget } from './theater/stage-target';
import type { StageCastMember } from '@wbfm/shared/schemas';

const voiceMocks = vi.hoisted(() => ({
  speak: vi.fn(async () => 'played' as const),
  stop: vi.fn(),
}));

vi.mock('./voice/use-stage-voice', () => ({
  useStageVoice: () => ({
    speak: voiceMocks.speak,
    stop: voiceMocks.stop,
    unlock: vi.fn(),
    speaking: false,
    getLevel: () => 0,
  }),
}));

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));
vi.mock('@/components/common/toast', () => ({
  useToast: () => ({ info: vi.fn(), success: vi.fn(), error: vi.fn() }),
}));

const actorMocks = vi.hoisted(() => ({ stopStageMove: vi.fn(), controller: undefined as undefined | null | object }));
const searchMocks = vi.hoisted(() => ({ params: new URLSearchParams('meeting=meeting-A') }));
vi.mock('next/navigation', () => ({ useSearchParams: () => searchMocks.params }));
vi.mock('@/features/avatar', () => ({
  scenePlacements: vi.fn(() => null),
  AvatarCanvasRouter: ({ controllerRef }: { controllerRef: { current: unknown } }) => {
    if (actorMocks.controller !== null) {
      controllerRef.current = actorMocks.controller ?? { stopStageMove: actorMocks.stopStageMove };
    }
    return <div data-testid="vrm-canvas" />;
  },
}));

function setup() {
  return renderHook(() => useStageController('script'));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  voiceMocks.stop.mockClear();
  voiceMocks.speak.mockClear();
  actorMocks.stopStageMove.mockClear();
  actorMocks.controller = undefined;
  searchMocks.params = new URLSearchParams('meeting=meeting-A');
});

describe('舞台控制层唤醒', () => {
  it('淡出后 poke 立即恢复；可见时高频 poke 不重复续期，到期后再次唤醒', () => {
    const { result } = setup();
    act(() => vi.advanceTimersByTime(2600));
    expect(result.current.controlsVisible).toBe(false);
    act(() => result.current.poke());
    expect(result.current.controlsVisible).toBe(true);

    act(() => vi.advanceTimersByTime(500));
    act(() => result.current.poke());
    act(() => vi.advanceTimersByTime(2100));
    expect(result.current.controlsVisible).toBe(false);

    act(() => result.current.poke());
    expect(result.current.controlsVisible).toBe(true);
  });

  it('StrictMode 首次 effect 清理并重建后，自动淡出仍会发生', () => {
    const { result } = renderHook(() => useStageController('script'), {
      wrapper: StrictMode,
    });
    act(() => vi.advanceTimersByTime(2600));
    expect(result.current.controlsVisible).toBe(false);
  });

  it('自动淡出后 H 一次直接显示；可见时 H 才切换为手动隐藏', () => {
    const { result } = setup();
    act(() => vi.advanceTimersByTime(2600));
    expect(result.current.controlsVisible).toBe(false);

    act(() => result.current.toggleUi());
    expect(result.current.controlsVisible).toBe(true);
    expect(result.current.uiHidden).toBe(false);

    act(() => result.current.toggleUi());
    expect(result.current.uiHidden).toBe(true);
  });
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

  it('TTS 直接 showSpeech 同步更新最近字幕，不只更新 speaker', () => {
    const { result } = setup();
    act(() => result.current.showSpeech('right', '正在播放的台词', 60_000));
    expect(result.current.speakingSlot).toBe('right');
    expect(result.current.speech.right).toBe('正在播放的台词');
    expect(result.current.lastLine).toEqual({ slot: 'right', text: '正在播放的台词' });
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

  it('镜头焦点切到另一席不改变当前 speaker/speech', () => {
    const { result } = setup();
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'still speaking', seq: 1, ttlMs: 60_000,
    }));
    act(() => result.current.applyDirection({ t: 'focus', slot: 'right' }));
    expect(result.current.focus).toBe('right');
    expect(result.current.speakingSlot).toBe('left');
    expect(result.current.speech.left).toBe('still speaking');
    expect(result.current.levelReader('left')()).toBeGreaterThan(0);
    expect(result.current.levelReader('right')()).toBe(0);
  });

  it('新台词取代旧席；旧台词的凭证/TTL 不会误清新句', () => {
    const { result } = setup();
    let firstId = 0;
    act(() => { firstId = result.current.sayLine('left')!.speechId; });
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'right', text: 'new', seq: 2, ttlMs: 5_000,
    }));
    expect(result.current.speech.left).toBeNull();
    expect(result.current.speech.right).toBe('new');
    expect(result.current.speakingSlot).toBe('right');

    act(() => result.current.clearSpeech('left', firstId));
    expect(result.current.speech.right).toBe('new');
    expect(result.current.speakingSlot).toBe('right');

    act(() => vi.advanceTimersByTime(1_100));
    expect(result.current.speech.right).toBe('new');
    expect(result.current.speakingSlot).toBe('right');
  });

  it('同文本连续播放也使用新凭证，旧 Promise 不能清掉第二次发言', () => {
    const { result } = setup();
    let firstId = 0;
    act(() => { firstId = result.current.sayLine('left')!.speechId; });
    let secondId = 0;
    act(() => { secondId = result.current.sayLine('left')!.speechId; });
    expect(secondId).not.toBe(firstId);

    act(() => result.current.clearSpeech(undefined, firstId));
    expect(result.current.speech.left).not.toBeNull();
    expect(result.current.speakingSlot).toBe('left');

    act(() => result.current.clearSpeech(undefined, secondId));
    expect(result.current.speech.left).toBeNull();
    expect(result.current.speakingSlot).toBeNull();
  });

  it('旧 TTL 回调晚到时不会误删新一代计时器，cast 仍能统一清理', () => {
    const { result } = setup();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'old', seq: 1, ttlMs: 1_000,
    }));
    const oldCallback = setTimeoutSpy.mock.calls.at(-1)?.[0] as () => void;
    act(() => result.current.applyDirection({
      t: 'speech', slot: 'left', text: 'new', seq: 2, ttlMs: 5_000,
    }));
    const newTimer = setTimeoutSpy.mock.results.at(-1)?.value;

    act(() => oldCallback());
    act(() => result.current.applyDirection({
      t: 'cast', members: [],
    }));
    expect(clearTimeoutSpy).toHaveBeenCalledWith(newTimer);
    setTimeoutSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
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

describe('B-162 同路由 query 切会目标', () => {
  it('meetingId 随 searchParams 更新，非法 id 回落 null', () => {
    const view = renderHook(() => useStageTarget());
    expect(view.result.current.meetingId).toBe('meeting-A');
    searchMocks.params = new URLSearchParams('meeting=meeting-B');
    view.rerender();
    expect(view.result.current.meetingId).toBe('meeting-B');
    searchMocks.params = new URLSearchParams('meeting=bad%2Fid');
    view.rerender();
    expect(view.result.current.meetingId).toBeNull();
  });
});

describe('B-162 会议世代切换停止旧走位', () => {
  const member: StageCastMember = {
    slot: 'left', kind: 'assistant', refId: 'member-A', displayName: 'A',
    avatarModelId: 'vrm:test.vrm', expression: 'neutral',
  };
  const layout = { leftPct: 31, topPct: 66, heightVh: 82, widthVh: 46,
    scale: 1, scaleOverride: 1, transition: '', focused: true, filter: 'none', zIndex: 1 };
  const actor = (generation: string) => <StageActor slot="left" member={member} layout={layout} live
    expression="neutral" speaking={false} showNameplate={false} getLevel={() => 0}
    onPlacementChange={vi.fn()} onActorScale={vi.fn()} movementGeneration={generation} />;

  it('首载不停止；世代变化只停一次，同世代重渲染不重复停止', () => {
    const view = render(actor('meeting-A:member-A'));
    expect(actorMocks.stopStageMove).not.toHaveBeenCalled();
    view.rerender(actor('meeting-A:member-A'));
    expect(actorMocks.stopStageMove).not.toHaveBeenCalled();
    view.rerender(actor('meeting-B:member-B'));
    expect(actorMocks.stopStageMove).toHaveBeenCalledTimes(1);
    view.rerender(actor('meeting-B:member-B'));
    expect(actorMocks.stopStageMove).toHaveBeenCalledTimes(1);
    view.rerender(actor('meeting-B:member-C'));
    expect(actorMocks.stopStageMove).toHaveBeenCalledTimes(2);
  });

  it('控制器晚就绪时在重试窗口补停，卸载后不再调用', () => {
    actorMocks.controller = null;
    const view = render(actor('meeting-A:member-A'));
    view.rerender(actor('meeting-B:member-B'));
    act(() => vi.advanceTimersByTime(600));
    expect(actorMocks.stopStageMove).not.toHaveBeenCalled();
    actorMocks.controller = { stopStageMove: actorMocks.stopStageMove };
    view.rerender(actor('meeting-B:member-B'));
    act(() => vi.advanceTimersByTime(200));
    expect(actorMocks.stopStageMove).toHaveBeenCalledTimes(1);
    view.unmount();
    actorMocks.controller = null;
    act(() => vi.advanceTimersByTime(1000));
    expect(actorMocks.stopStageMove).toHaveBeenCalledTimes(1);
  });
});

describe('舞台语音回调稳定性', () => {
  it('voice 对象随渲染变化时，stop 仍保持稳定引用', () => {
    const sayLine = vi.fn();
    const clearSpeech = vi.fn();
    const { result, rerender } = renderHook(() => useStageSpeech({
      mode: 'theater', cast: [], sayLine, clearSpeech,
    }));
    const stop = result.current.stop;
    rerender();
    expect(result.current.stop).toBe(stop);
    act(() => result.current.stop());
    expect(voiceMocks.stop).toHaveBeenCalledTimes(1);
  });
});
