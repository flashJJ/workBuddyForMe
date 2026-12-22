// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import { useMeetingVoice } from './use-meeting-voice';
import { CAST, message, voiceMock } from './__tests__/use-meeting-voice-fixtures';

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
});
