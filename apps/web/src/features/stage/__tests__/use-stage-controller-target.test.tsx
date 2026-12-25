// @vitest-environment jsdom
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStageSpeech } from '../voice/use-stage-speech';
import { StageActor } from '../stage-view/stage-actor';
import { useStageTarget } from '../theater/stage-target';
import type { StageCastMember } from '@wbfm/shared/schemas';

const voiceMocks = vi.hoisted(() => ({
  speak: vi.fn(async () => 'played' as const),
  stop: vi.fn(),
}));

vi.mock('../voice/use-stage-voice', () => ({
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
