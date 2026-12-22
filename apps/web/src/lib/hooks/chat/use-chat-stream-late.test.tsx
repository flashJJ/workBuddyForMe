// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useChatStream } from './use-chat-stream';
import { sseResponse, stubFetch } from './use-chat-stream-fixtures';

describe('useChatStream（TR-24.1 晚到与错误边界）', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('onStreamingChange(false) 内同步启动新流后，旧回调返回不清掉新 handlers', async () => {
    const never = () => new Promise<Response>(() => {});
    stubFetch(never);
    const { result } = renderHook(() => useChatStream());
    let stops = 0;
    const startSecond = () => {
      void result.current.send({ assistantId: 'a2', content: 'second' }, {
        onStreamingChange: (streaming) => { if (!streaming) stops += 1; },
      });
    };
    act(() => {
      void result.current.send({ assistantId: 'a1', content: 'first' }, {
        onStreamingChange: (streaming) => { if (!streaming) startSecond(); },
      });
    });
    act(() => result.current.stop()); // 旧 false 回调同步启动第二流。
    act(() => result.current.stop()); // 第二流仍必须有自己的 false 通知。
    expect(stops).toBe(1);
  });

  it('错误事件透传 code/message', async () => {    stubFetch(async () =>
      sseResponse([
        'event: meta\ndata: {"messageId":"m","conversationId":"c"}\n\n',
        'event: error\ndata: {"code":"VALIDATION_ERROR","message":"未配置模型"}\n\n',
      ]),
    );
    const onError = vi.fn();
    const { result } = renderHook(() => useChatStream());
    await act(async () => {
      await result.current.send({ assistantId: 'a1', content: 'hi' }, { onError });
    });
    expect(onError).toHaveBeenCalledWith({ code: 'VALIDATION_ERROR', message: '未配置模型' });
  });

  it('语音保活：done 后 streaming 立即复位，尾部 voice_audio/final 仍完整派发', async () => {
    stubFetch(async () =>
      sseResponse([
        'event: delta\ndata: {"content":"你好"}\n\n',
        'event: done\ndata: {"content":"你好","usage":null}\n\n',
        'event: voice_audio\ndata: {"fragment":"","spoken":"你好","audio":"wav","sampleRate":16000,"final":false}\n\n',
        'event: voice_audio\ndata: {"fragment":"","spoken":"","audio":null,"sampleRate":0,"final":true}\n\n',
        'event: voice_state\ndata: {"state":"idle"}\n\n',
      ]),
    );

    const handlers = {
      onDone: vi.fn(),
      onVoiceAudio: vi.fn(),
      onVoiceState: vi.fn(),
      onStreamingChange: vi.fn(),
    };
    const { result } = renderHook(() => useChatStream());
    await act(async () => {
      await result.current.send(
        { assistantId: 'a1', content: 'hi', voice: { tts: true } },
        handlers,
      );
    });

    expect(handlers.onDone).toHaveBeenCalledTimes(1);
    // 尾部音频两帧（含 final）与 idle 均未因 done 而丢失
    expect(handlers.onVoiceAudio).toHaveBeenCalledTimes(2);
    expect(handlers.onVoiceAudio.mock.calls[1]![0].final).toBe(true);
    expect(handlers.onVoiceState).toHaveBeenCalledWith({ state: 'idle' });
    expect(result.current.streaming).toBe(false);
  });
});
