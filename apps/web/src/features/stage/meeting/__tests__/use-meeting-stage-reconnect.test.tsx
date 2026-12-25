// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, setupMsw } from '@wbfm/ai/testing/msw';
import type { MeetingDetailView, MeetingMessageRecord } from '@wbfm/shared/types';
import { nextSseRetryDelay, useMeetingStage } from '../../stage-view/use-meeting-stage';
import type { StageController } from '../../stage-runtime/use-stage-controller';

const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: api.get, withManagedHeaders: () => ({}) };
});

const server = setupMsw();

const message: MeetingMessageRecord = {
  id: 'msg-1', meetingId: 'm1', seq: 1, speakerKind: 'assistant', speakerId: 'a',
  speakerName: '甲', content: '不要重复', emotionTag: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const detail: MeetingDetailView = {
  meeting: {
    id: 'm1', topic: '重连', status: 'active', mode: 'manual', autoRounds: 0,
    memberIds: ['a', 'b'], modelId: null, createdAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
  },
  members: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }],
  messages: [message],
  turnActive: false,
  turn: { id: 'turn-1', revision: 8, state: 'idle' },
};

function controller(): StageController {
  return { applyDirection: vi.fn(), clearSpeech: vi.fn() } as unknown as StageController;
}

function sse(event: string, data: unknown): Response {
  return new Response(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`, { status: 200 });
}

function heldStream(): Response {
  return new Response(new ReadableStream<Uint8Array>({ start() {} }), { status: 200 });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

let visibilityDescriptor: PropertyDescriptor | undefined;

function setVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.spyOn(window, 'setInterval').mockImplementation((() => 1) as unknown as typeof window.setInterval);
  api.get.mockResolvedValue(detail);
  visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
});

afterEach(() => {
  if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor);
  else Reflect.deleteProperty(document, 'visibilityState');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('useMeetingStage SSE 有界重连', () => {
  it('意外 done 后 500ms 重连，先校准且 replay 消息不重复', async () => {
    let requests = 0;
    server.use(http.get('/api/meetings/:id/events', () => {
      requests += 1;
      return requests === 1
        ? sse('meeting_message', { meetingId: 'm1', message })
        : heldStream();
    }));
    const { result, unmount } = renderHook(() => useMeetingStage('m1', controller()));
    await flush();
    expect(requests).toBe(1);
    expect(result.current.messages).toHaveLength(1);

    await advance(499);
    expect(requests).toBe(1);
    await advance(1);
    await flush();
    expect(requests).toBe(2);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(result.current.needsCalibration).toBe(false);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.idleRevision).toBe(8);
    unmount();
  });

  it('卸载主动 abort 后不再建立连接', async () => {
    let requests = 0;
    server.use(http.get('/api/meetings/:id/events', () => {
      requests += 1;
      return new Response(null, { status: 200 });
    }));
    const { unmount } = renderHook(() => useMeetingStage('m1', controller()));
    await flush();
    expect(requests).toBe(1);

    unmount();
    await advance(20_000);
    expect(requests).toBe(1);
  });

  it('切会后旧会议不重连，新会议独立连接', async () => {
    const requests: string[] = [];
    server.use(http.get('/api/meetings/:id/events', ({ params }) => {
      requests.push(String(params.id));
      return new Response(null, { status: 503 });
    }));
    const { rerender, unmount } = renderHook(
      ({ meetingId }) => useMeetingStage(meetingId, controller()),
      { initialProps: { meetingId: 'm1' } },
    );
    await flush();
    expect(requests).toEqual(['m1']);

    rerender({ meetingId: 'm2' });
    await flush();
    await advance(20_000);
    expect(requests.filter((id) => id === 'm1')).toHaveLength(1);
    expect(requests).toContain('m2');
    unmount();
  });

  it('会议终态后 abort 且不重连、不拉取重连详情', async () => {
    let requests = 0;
    server.use(http.get('/api/meetings/:id/events', () => {
      requests += 1;
      return sse('meeting_status', {
        meetingId: 'm1', status: 'finished', mode: 'manual', autoRounds: 0,
      });
    }));
    const { result } = renderHook(() => useMeetingStage('m1', controller()));
    await flush();
    expect(result.current.status).toBe('finished');

    await advance(20_000);
    expect(requests).toBe(1);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('隐藏时不做快速重试，visible 立即唤醒', async () => {
    let requests = 0;
    server.use(http.get('/api/meetings/:id/events', () => {
      requests += 1;
      return requests === 1 ? new Response(null, { status: 200 }) : heldStream();
    }));
    renderHook(() => useMeetingStage('m1', controller()));
    await flush();
    expect(requests).toBe(1);

    setVisibility('hidden');
    await advance(500);
    expect(requests).toBe(1);
    await advance(9_999);
    expect(requests).toBe(1);
    setVisibility('visible');
    await flush();
    expect(requests).toBe(2);
  });

  it('指数退避封顶 10s，jitter 限制在 0.8–1.2', async () => {
    expect(nextSseRetryDelay(1, () => 0)).toBe(400);
    expect(nextSseRetryDelay(1, () => 1)).toBe(600);
    expect(nextSseRetryDelay(1, () => 0.5)).toBe(500);
    expect(nextSseRetryDelay(2, () => 0.5)).toBe(1000);
    expect(nextSseRetryDelay(3, () => 0.5)).toBe(2000);
    expect(nextSseRetryDelay(8, () => 0.5)).toBe(10_000);
    expect(nextSseRetryDelay(100, () => 1)).toBe(10_000);

    let requests = 0;
    server.use(http.get('/api/meetings/:id/events', () => {
      requests += 1;
      return new Response(null, { status: 503 });
    }));
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const { unmount } = renderHook(() => useMeetingStage('m1', controller()));
    await flush();
    const scheduled: number[] = [];
    for (const delay of [500, 1000, 2000, 4000, 8000, 10_000, 10_000]) {
      await advance(delay);
      scheduled.push(...setTimeoutSpy.mock.calls
        .map(([, ms]) => ms)
        .filter((ms): ms is number => typeof ms === 'number' && ms >= 500));
      setTimeoutSpy.mockClear();
    }
    expect(scheduled.slice(0, 6)).toEqual([500, 1000, 2000, 4000, 8000, 10_000]);
    expect(Math.max(...scheduled)).toBeLessThanOrEqual(10_000);
    expect(requests).toBeGreaterThan(1);
    unmount();
  });
});
