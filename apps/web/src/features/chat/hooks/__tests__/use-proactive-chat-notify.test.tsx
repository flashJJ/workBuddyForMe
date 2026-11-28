// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { useProactiveChat } from '../use-proactive-chat';

function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

const HAPPY_SSE = [
  'event: meta\ndata: {"messageId":"proactive-x","conversationId":"","proactive":true}\n\n',
  'event: delta\ndata: {"content":"嗨，"}\n\n',
  'event: delta\ndata: {"content":"最近在忙什么？"}\n\n',
  'event: done\ndata: {"content":"嗨，最近在忙什么？","usage":null}\n\n',
];

function makeArgs(overrides: Partial<Parameters<typeof useProactiveChat>[0]> = {}): Parameters<typeof useProactiveChat>[0] {
  return {
    assistantId: 'a1',
    conversationId: null,
    voiceSettings: {
      ...DEFAULT_VOICE_SETTINGS,
      proactiveEnabled: true,
      proactiveIdleSeconds: 300,
      avatarEnabled: true,
    },
    ttsReady: true,
    hasVisualOutlet: true,
    hasChatModel: true,
    busy: false,
    onAudio: vi.fn(),
    onCancelPlayback: vi.fn(),
    ...overrides,
  };
}

describe('useProactiveChat v5.9（通知通道）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('主窗隐藏：只发系统通知，不保留气泡，请求标注 notification', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const fetchSpy = vi.fn().mockResolvedValue(sseResponse(HAPPY_SSE));
    vi.stubGlobal('fetch', fetchSpy);
    const onNotify = vi.fn();
    const { result } = renderHook(() =>
      useProactiveChat(
        makeArgs({ notifyEnabled: true, notifyTitle: '雪团', onNotify, hasVisualOutlet: false }),
      ),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });

    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith({ title: '雪团', body: '嗨，最近在忙什么？' });
    expect(result.current.bubble).toBeNull();
    const body = JSON.parse(fetchSpy.mock.calls[0]![1].body as string);
    expect(body.selfContext).toEqual({ channel: 'notification' });
  });

  it('主窗可见且有视觉出口：只走气泡，不发通知', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(sseResponse(HAPPY_SSE));
    vi.stubGlobal('fetch', fetchSpy);
    const onNotify = vi.fn();
    const { result } = renderHook(() =>
      useProactiveChat(makeArgs({ notifyEnabled: true, notifyTitle: '雪团', onNotify })),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });

    expect(onNotify).not.toHaveBeenCalled();
    expect(result.current.bubble?.content).toBe('嗨，最近在忙什么？');
    const body = JSON.parse(fetchSpy.mock.calls[0]![1].body as string);
    expect(body.selfContext).toEqual({ channel: 'bubble' });
  });

  it('无视觉出口且通知未启用：不武装、不发起', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderHook(() => useProactiveChat(makeArgs({ hasVisualOutlet: false })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('安静模式：即使通知可用也不武装、不发起', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderHook(() =>
      useProactiveChat(
        makeArgs({ quiet: true, notifyEnabled: true, onNotify: vi.fn(), hasVisualOutlet: false }),
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('后端空轮：不产生气泡、不发通知，且不计入低频闸门', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const emptySse = ['event: done\ndata: {"content":"","usage":null}\n\n'];
    const fetchSpy = vi.fn().mockResolvedValue(sseResponse(emptySse));
    vi.stubGlobal('fetch', fetchSpy);
    const onNotify = vi.fn();
    const { result } = renderHook(() =>
      useProactiveChat(
        makeArgs({ notifyEnabled: true, notifyTitle: '雪团', onNotify, hasVisualOutlet: false }),
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.bubble).toBeNull();
    expect(result.current.active).toBe(false);
    expect(onNotify).not.toHaveBeenCalled();
    // 空轮不算「说出口」：再等一个完整阈值会重新请求，而不是被低频闸门锁住
    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('进行中被打断：不发通知，气泡立即收起', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const fetchSpy = vi.fn().mockImplementation((_url: string, init: { signal: AbortSignal }) => {
      init.signal.addEventListener('abort', () =>
        controller.error(new DOMException('Aborted', 'AbortError')),
      );
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(streamController) {
              controller = streamController;
              streamController.enqueue(
                encoder.encode(
                  'event: meta\ndata: {"messageId":"proactive-x","conversationId":"","proactive":true}\n\n',
                ),
              );
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);
    const onNotify = vi.fn();
    const { result, rerender } = renderHook(
      ({ busy }) =>
        useProactiveChat(
          makeArgs({ notifyEnabled: true, notifyTitle: '雪团', onNotify, hasVisualOutlet: false, busy }),
        ),
      { initialProps: { busy: false } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.bubble?.status).toBe('streaming');

    rerender({ busy: true });
    expect(fetchSpy.mock.calls[0]![1].signal.aborted).toBe(true);
    expect(result.current.bubble).toBeNull();
    expect(onNotify).not.toHaveBeenCalled();
  });
});
