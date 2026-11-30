// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useScriptBgm } from '../use-script-bgm';

const playMock = vi.fn(() => Promise.resolve());
const pauseMock = vi.fn();

beforeEach(() => {
  playMock.mockClear();
  pauseMock.mockClear();
  vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(playMock);
  vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(pauseMock);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function baseArgs(cue: { id: string; volume: number; key: number } | null) {
  return { enabled: true, playing: true, ready: true, cue };
}

describe('v6.1 L5：useScriptBgm', () => {
  it('sound cue 换曲并循环播放，基础音量取 cue.volume', () => {
    const { unmount } = renderHook(() => useScriptBgm(baseArgs({ id: 'bgm:theme-warm', volume: 0.3, key: 1 })));

    expect(playMock).toHaveBeenCalledTimes(1);
    const el = playMock.mock.instances[0] as unknown as HTMLAudioElement;
    expect(el.src).toContain('/audio/music/theme-warm.mp3');
    expect(el.loop).toBe(true);
    expect(el.volume).toBeCloseTo(0.3, 5);
    unmount();
  });

  it('同一曲目再次触发只重播，不重复创建元素', () => {
    const { rerender } = renderHook(({ cue }) => useScriptBgm(baseArgs(cue)), {
      initialProps: { cue: { id: 'bgm:theme-song-1', volume: 0.2, key: 1 } },
    });
    rerender({ cue: { id: 'bgm:theme-song-1', volume: 0.5, key: 2 } });

    expect(playMock).toHaveBeenCalledTimes(2);
    expect(playMock.mock.instances[0]).toBe(playMock.mock.instances[1]);
    const el = playMock.mock.instances[1] as unknown as HTMLAudioElement;
    expect(el.src).toContain('/audio/music/theme-song-1.mp3');
    expect(el.volume).toBeCloseTo(0.5, 5);
  });

  it('暂停与退出会停声，未登记曲目不播放', () => {
    const { rerender, unmount } = renderHook(
      ({ playing, cue }) => useScriptBgm({ ...baseArgs(cue), playing }),
      { initialProps: { playing: true, cue: { id: 'bgm:unknown', volume: 0.3, key: 1 } } },
    );
    expect(playMock).not.toHaveBeenCalled();

    rerender({ playing: true, cue: { id: 'bgm:theme-calm', volume: 0.3, key: 2 } });
    expect(playMock).toHaveBeenCalledTimes(1);

    act(() => rerender({ playing: false, cue: { id: 'bgm:theme-calm', volume: 0.3, key: 2 } }));
    expect(pauseMock).toHaveBeenCalled();

    unmount();
  });
});
