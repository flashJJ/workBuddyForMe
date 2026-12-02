// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DEFAULT_VOICE_SETTINGS } from '@wbfm/shared/schemas';
import { HttpResponse, http, setupMsw } from '@wbfm/ai/testing/msw';
import { useProactiveChat } from '../use-proactive-chat';

const META_CHUNK =
  'event: meta\ndata: {"messageId":"proactive-x","conversationId":"","proactive":true}\n\n';

// jsdom 的 AbortSignal 与 Node/undici 不是同一实现，MSW 拦截会因 instanceof 校验失败
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

/** 先吐一条 meta 再挂起的 SSE：客户端 abort 时让流报错 */
const state = vi.hoisted(() => ({ requests: 0, aborted: false }));

const server = setupMsw([
  http.post('*/api/chat/proactive', ({ request }) => {
    state.requests += 1;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(META_CHUNK));
        request.signal.addEventListener('abort', () => {
          state.aborted = true;
          try {
            controller.error(new DOMException('Aborted', 'AbortError'));
          } catch {
            // 流已关闭：忽略
          }
        });
      },
    });
    return new HttpResponse(stream, { headers: { 'content-type': 'text/event-stream' } });
  }),
]);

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
    state.requests = 0;
    state.aborted = false;
  });
  afterEach(() => {
    vi.useRealTimers();
    server.resetHandlers();
  });

  it('quiet 生效后中止在途主动轮、停播且不补播', async () => {
    const onCancelPlayback = vi.fn();
    const { result, rerender } = renderHook(
      ({ quiet }) => useProactiveChat(makeArgs({ quiet, onCancelPlayback })),
      { initialProps: { quiet: false } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(305_000);
    });
    expect(state.requests).toBe(1);
    expect(result.current.bubble?.status).toBe('streaming');

    rerender({ quiet: true });
    expect(onCancelPlayback).toHaveBeenCalled();
    expect(result.current.bubble).toBeNull();
    expect(state.aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });
    expect(state.requests).toBe(1);
  });
});
