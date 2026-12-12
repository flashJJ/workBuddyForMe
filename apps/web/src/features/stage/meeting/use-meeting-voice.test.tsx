// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import type { StageCastMember } from '@wbfm/shared/schemas';
import { useMeetingVoice } from './use-meeting-voice';
import type { StageVoice } from '../voice/use-stage-voice';

const CAST: StageCastMember[] = [
  { slot: 'left', kind: 'assistant', refId: 'a', displayName: 'A', avatarModelId: 'vrm:a', expression: 'neutral' },
  { slot: 'right', kind: 'assistant', refId: 'b', displayName: 'B', avatarModelId: 'vrm:b', expression: 'neutral' },
];

function message(seq: number, speakerId = 'a'): MeetingMessageRecord {
  return {
    id: `m${seq}`, meetingId: 'meeting', seq, speakerKind: 'assistant', speakerId,
    speakerName: speakerId, content: `line ${seq}`, emotionTag: null,
    createdAt: new Date(0).toISOString(),
  };
}

function voiceMock(): StageVoice & { speak: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> } {
  return {
    speak: vi.fn(async () => 'played' as const),
    stop: vi.fn(),
    unlock: vi.fn(),
    speaking: false,
    getLevel: () => 0,
  };
}

describe('useMeetingVoice', () => {
  it('历史消息不自动朗读；开启后新消息按 seq 和角色声线播放', async () => {
    const voice = voiceMock();
    const showSpeech = vi.fn(() => 1);
    const clearSpeech = vi.fn();
    const { rerender } = renderHook(
      ({ messages, enabled }) => useMeetingVoice({
        meetingId: 'm1', enabled, messages, cast: CAST, voice, showSpeech, clearSpeech,
      }),
      { initialProps: { messages: [message(1)] as MeetingMessageRecord[], enabled: true } },
    );
    await act(async () => { await Promise.resolve(); });
    expect(voice.speak).not.toHaveBeenCalled();
    expect(clearSpeech).not.toHaveBeenCalled();

    await act(async () => {
      rerender({ messages: [message(1), message(2, 'b')], enabled: true });
      await Promise.resolve();
    });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    expect(voice.speak).toHaveBeenCalledWith('line 2', 'vrm:b', undefined);
  });

  it('A 的语音未播完时 B 不入队抢字幕；A 播完后 B 才接管', async () => {
    let resolveA!: (value: 'played') => void;
    const voice = voiceMock();
    voice.speak
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockResolvedValueOnce('played');
    const showSpeech = vi.fn(() => 42);
    const clearSpeech = vi.fn();
    const { rerender } = renderHook(
      ({ messages }) => useMeetingVoice({
        meetingId: 'm1', enabled: true, messages, cast: CAST, voice, showSpeech, clearSpeech,
      }),
      { initialProps: { messages: [] as MeetingMessageRecord[] } },
    );

    await act(async () => { rerender({ messages: [message(1, 'a')] }); });
    expect(showSpeech).toHaveBeenLastCalledWith('left', 'line 1');
    await act(async () => { rerender({ messages: [message(1, 'a'), message(2, 'b')] }); });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    expect(showSpeech).toHaveBeenCalledTimes(1);
    expect(clearSpeech).not.toHaveBeenCalled();

    await act(async () => {
      resolveA('played');
      await Promise.resolve();
    });
    expect(clearSpeech).toHaveBeenCalledWith('left', 42);
    expect(showSpeech).toHaveBeenLastCalledWith('right', 'line 2');
    expect(voice.speak).toHaveBeenCalledTimes(2);
  });

  it('TTS failed 保留 fallbackSeq 供文本正弦兜底，下一条开始时清除', async () => {
    const voice = voiceMock();
    voice.speak.mockResolvedValueOnce('failed').mockResolvedValueOnce('played');
    const showSpeech = vi.fn(() => 42);
    const clearSpeech = vi.fn();
    const { result, rerender } = renderHook(
      ({ messages }) => useMeetingVoice({
        meetingId: 'm1', enabled: true, messages, cast: CAST, voice, showSpeech, clearSpeech,
      }),
      { initialProps: { messages: [] as MeetingMessageRecord[] } },
    );
    await act(async () => { rerender({ messages: [message(1, 'a')] }); await Promise.resolve(); });
    expect(result.current.fallbackSeq).toBe(1);
    expect(showSpeech).toHaveBeenLastCalledWith('left', 'line 1', expect.any(Number));

    await act(async () => { rerender({ messages: [message(1, 'a'), message(2, 'b')] }); await Promise.resolve(); });
    expect(result.current.fallbackSeq).toBeNull();
    expect(voice.speak).toHaveBeenLastCalledWith('line 2', 'vrm:b', undefined);
  });

  it('停止后旧 speak finally 不清掉新一代发言', async () => {
    let resolveFirst!: (value: 'played' | 'canceled') => void;
    const voice = voiceMock();
    voice.speak.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const showSpeech = vi.fn(() => 42);
    const clearSpeech = vi.fn();
    const { rerender } = renderHook(
      ({ meetingId, messages }) => useMeetingVoice({
        meetingId, enabled: true, messages, cast: CAST, voice, showSpeech, clearSpeech,
      }),
      { initialProps: { meetingId: 'm1', messages: [] as MeetingMessageRecord[] } },
    );
    await act(async () => {
      rerender({ meetingId: 'm1', messages: [message(1)] });
      await Promise.resolve();
    });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    clearSpeech.mockClear();

    act(() => {
      // 切换 meetingId 触发代际失效；等价于退出旧会议。
      rerender({ meetingId: 'm2', messages: [message(1)] });
    });
    expect(clearSpeech).toHaveBeenCalledTimes(1);
    expect(clearSpeech).toHaveBeenCalledWith();
    resolveFirst('canceled');
    await act(async () => { await Promise.resolve(); });
    expect(clearSpeech).not.toHaveBeenCalledWith('left', 42);
  });

  it('同角色连续两句串行播放，各自使用独立 speechId 清理', async () => {
    const voice = voiceMock();
    let resolveFirst!: (value: 'played') => void;
    voice.speak
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce('played');
    const showSpeech = vi.fn()
      .mockReturnValueOnce(101)
      .mockReturnValueOnce(102);
    const clearSpeech = vi.fn();
    const { rerender } = renderHook(
      ({ messages }) => useMeetingVoice({
        meetingId: 'm1', enabled: true, messages, cast: CAST, voice, showSpeech, clearSpeech,
      }),
      { initialProps: { messages: [] as MeetingMessageRecord[] } },
    );

    await act(async () => { rerender({ messages: [message(1, 'a'), message(2, 'a')] }); });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    expect(showSpeech).toHaveBeenNthCalledWith(1, 'left', 'line 1');
    expect(clearSpeech).not.toHaveBeenCalledWith('left', 101);
    await act(async () => {
      resolveFirst('played');
      await Promise.resolve();
    });
    expect(clearSpeech).toHaveBeenCalledWith('left', 101);
    expect(voice.speak).toHaveBeenCalledTimes(2);
    expect(voice.speak).toHaveBeenNthCalledWith(2, 'line 2', 'vrm:a', undefined);
    expect(showSpeech).toHaveBeenNthCalledWith(2, 'left', 'line 2');
    await act(async () => { await Promise.resolve(); });
    expect(clearSpeech).toHaveBeenLastCalledWith('left', 102);
  });

  it('播放中 cast 更新不停止/重播当前句，下一句使用新映射', async () => {
    const voice = voiceMock();
    let resolveFirst!: (value: 'played') => void;
    voice.speak.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const showSpeech = vi.fn(() => 1);
    const { rerender } = renderHook(
      ({ messages, cast }) => useMeetingVoice({
        meetingId: 'm1', enabled: true, messages, cast, voice, showSpeech, clearSpeech: vi.fn(),
      }),
      { initialProps: { messages: [] as MeetingMessageRecord[], cast: CAST } },
    );
    await act(async () => {
      rerender({ messages: [message(1)], cast: CAST });
      await Promise.resolve();
    });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    voice.stop.mockClear();

    const updatedCast = CAST.map((m) => m.refId === 'a' ? { ...m, slot: 'center' as const } : m);
    rerender({ messages: [message(1)], cast: updatedCast });
    expect(voice.stop).not.toHaveBeenCalled();
    expect(voice.speak).toHaveBeenCalledTimes(1);
    expect(showSpeech).toHaveBeenLastCalledWith('left', 'line 1');

    await act(async () => {
      resolveFirst('played');
      await Promise.resolve();
      rerender({ messages: [message(1), message(2)], cast: updatedCast });
      await Promise.resolve();
    });
    expect(voice.speak).toHaveBeenCalledTimes(2);
    expect(showSpeech).toHaveBeenLastCalledWith('center', 'line 2');
  });

  it.each(['canceled', 'silent'] as const)('%s 不触发失败提示，仍按该代际清理当前字幕', async (resultType) => {
    const voice = voiceMock();
    voice.speak.mockResolvedValueOnce(resultType);
    const showSpeech = vi.fn(() => 77);
    const clearSpeech = vi.fn();
    const onError = vi.fn();
    const { result, rerender } = renderHook(
      ({ enabled, messages }) => useMeetingVoice({
        meetingId: 'm1', enabled, messages, cast: CAST, voice, showSpeech, clearSpeech, onError,
      }),
      { initialProps: { enabled: true, messages: [] as MeetingMessageRecord[] } },
    );
    await act(async () => {
      rerender({ enabled: true, messages: [message(1)] });
      await Promise.resolve();
    });
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.fallbackSeq).toBeNull();
    expect(clearSpeech).toHaveBeenCalledWith('left', 77);
  });

  it('关闭声音或会议进入终态（enabled=false）立即停止并丢弃待播队列', async () => {
    let resolveFirst!: (value: 'played') => void;
    const voice = voiceMock();
    voice.speak.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const clearSpeech = vi.fn();
    const { result, rerender } = renderHook(
      ({ enabled, messages }) => useMeetingVoice({
        meetingId: 'm1', enabled, messages, cast: CAST, voice,
        showSpeech: vi.fn(() => 1), clearSpeech,
      }),
      { initialProps: { enabled: true, messages: [] as MeetingMessageRecord[] } },
    );
    await act(async () => {
      rerender({ enabled: true, messages: [message(1), message(2)] });
      await Promise.resolve();
    });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    voice.stop.mockClear(); // 挂载/meetingId 初始化也会停止一次
    clearSpeech.mockClear();
    rerender({ enabled: false, messages: [message(1), message(2)] });
    expect(voice.stop).toHaveBeenCalledTimes(1);
    expect(clearSpeech).toHaveBeenCalledTimes(1);
    expect(clearSpeech).toHaveBeenCalledWith();
    expect(result.current.speakingSeq).toBeNull();

    resolveFirst('played');
    await act(async () => { await Promise.resolve(); });
    expect(voice.speak).toHaveBeenCalledTimes(1);
    expect(result.current.fallbackSeq).toBeNull();
  });

  it('旧 speak 未决时 stop，新 final 仍能立即接管并保持发言状态', async () => {
    let resolveFirst!: (value: 'played' | 'canceled') => void;
    let resolveSecond!: (value: 'played' | 'canceled') => void;
    const voice = voiceMock();
    voice.speak
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    const showSpeech = vi.fn(() => 42);
    const clearSpeech = vi.fn();
    const { result, rerender } = renderHook(
      ({ nextMessages }) => useMeetingVoice({
        meetingId: 'm1', enabled: true, messages: nextMessages, cast: CAST,
        voice, showSpeech, clearSpeech,
      }),
      { initialProps: { nextMessages: [] as MeetingMessageRecord[] } },
    );
    await act(async () => { rerender({ nextMessages: [message(1)] }); });
    expect(voice.speak).toHaveBeenCalledTimes(1);

    act(() => result.current.stop());
    await act(async () => {
      rerender({ nextMessages: [message(1), message(2, 'b')] });
      await Promise.resolve();
    });
    expect(voice.speak).toHaveBeenCalledTimes(2);
    expect(voice.speak).toHaveBeenLastCalledWith('line 2', 'vrm:b', undefined);
    expect(result.current.speakingSeq).toBe(2);

    await act(async () => {
      resolveFirst('canceled');
      await Promise.resolve();
    });
    expect(result.current.speakingSeq).toBe(2);
    expect(clearSpeech).not.toHaveBeenCalledWith('left', 42);

    await act(async () => {
      resolveSecond('played');
      await Promise.resolve();
    });
    expect(result.current.speakingSeq).toBeNull();
  });
});
