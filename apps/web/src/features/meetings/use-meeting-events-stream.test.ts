// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, setupMsw } from '@wbfm/ai/testing/msw';
import { consumeMeetingEventStream } from './use-meeting-events-stream';

// jsdom AbortSignal 与 Node/undici 不同实现，MSW 拦截时需要同一构造器。
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const server = setupMsw();
const URL = 'http://127.0.0.1:42337/api/meetings/m1/events';

function streamWithChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

const visibleDocument = {
  visibilityState: 'visible',
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
} as unknown as Document;

afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});

describe('会场 SSE 重连', () => {
  it('意外 EOF 后退避重连，先校准再收事件；主动 abort 后不再连接', async () => {
    let requests = 0;
    server.use(http.get(URL, () => {
      requests += 1;
      const body = requests === 1 ? streamWithChunks([]) : streamWithChunks([
        'event: meeting_turn_state\ndata: {"revision":2,"state":"idle"}\n\n',
      ]);
      return new Response(body, { status: 200 });
    }));
    const timers: Array<{ fn: () => void; delay: number }> = [];
    const controller = new AbortController();
    const closed = vi.fn();
    const order: string[] = [];
    const recovered = vi.fn(async () => { order.push('recover'); });
    const frames: unknown[] = [];
    const promise = consumeMeetingEventStream({
      url: URL, signal: controller.signal, isActive: () => true,
      onFrame: (frame) => { frames.push(frame); order.push('frame'); },
      onClosed: closed, onRecover: recovered,
      initialDelayMs: 500, random: () => 0.5, documentRef: visibleDocument,
      setTimeoutFn: ((fn: () => void, delay: number) => {
        timers.push({ fn, delay });
        return timers.length as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout,
      clearTimeoutFn: vi.fn(),
    });
    await vi.waitFor(() => expect(requests).toBe(1));
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(timers[0]?.delay).toBe(500);
    timers[0]!.fn();
    await vi.waitFor(() => expect(requests).toBe(2));
    await vi.waitFor(() => expect(recovered).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    expect(order).toEqual(['recover', 'frame']);
    controller.abort();
    await promise;
    expect(requests).toBe(2);
  });

  it('会议终态使 isActive=false 时 EOF 后不重连', async () => {
    let requests = 0;
    server.use(http.get(URL, () => {
      requests += 1;
      return new Response(streamWithChunks([]), { status: 200 });
    }));
    let active = true;
    const promise = consumeMeetingEventStream({
      url: URL, signal: new AbortController().signal, isActive: () => active,
      onFrame: () => {}, onClosed: async () => { active = false; },
      documentRef: visibleDocument,
      setTimeoutFn: ((fn: () => void) => {
        fn();
        return 1 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout,
    });
    await promise;
    expect(requests).toBe(1);
  });
});
