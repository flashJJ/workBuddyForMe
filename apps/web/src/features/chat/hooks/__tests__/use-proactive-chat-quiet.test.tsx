// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { useProactiveChat } from '../use-proactive-chat';

const META_CHUNK =
  'event: meta\ndata: {"messageId":"proactive-x","conversationId":"","proactive":true}\n\n';

/** 不主动关闭的流：abort 时让 body 报错，模拟真实 fetch */
function bindHangingStream(fetchSpy: ReturnType<typeof vi.fn>) {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  fetchSpy.mockImplementation((_url: string, init: { signal: AbortSignal }) => {
    init.signal.addEventListener('abort', () =>
      controller.error(new DOMException('Aborted', 'AbortError')),
    );
    return Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
            c.enqueue(encoder.encode(META_CHUNK));
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
  });
}

function makeArgs(overrides: Partial<Parameters<typeof useProactiveChat>[0]> = {}) {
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

describe('v6.5 M3：主动搭话的安静/静音门控', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('quiet 生效后中止在途主动轮、停播且不补播', async () => {
    const fetchSpy = vi.fn();
    bindHangingStream(fetchSpy);
    vi.stubGlobal('fetch', fetchSpy);
    const onCancelPlayback = vi.fn();
    const { result, rerender } = renderHook(
      ({ quiet }) => useProactiveChat(makeArgs({ quiet, onCancelPlayback })),
      { initialProps: { quiet: false } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current.bubble?.status).toBe('streaming');

    rerender({ quiet: true });
    expect(onCancelPlayback).toHaveBeenCalled();
    expect(result.current.bubble).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
