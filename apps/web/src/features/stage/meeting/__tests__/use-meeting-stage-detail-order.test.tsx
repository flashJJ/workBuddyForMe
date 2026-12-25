// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, setupMsw } from '@wbfm/ai/testing/msw';
import type { MeetingDetailView } from '@wbfm/shared/types';
import { useMeetingStage } from '../../stage-view/use-meeting-stage';
import type { StageController } from '../../stage-runtime/use-stage-controller';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: api.get, withManagedHeaders: () => ({}) };
});
const server = setupMsw();

function detail(overrides: Partial<MeetingDetailView> = {}): MeetingDetailView {
  return {
    meeting: {
      id: 'm1', topic: '乱序详情', status: 'active', mode: 'manual', autoRounds: 0,
      memberIds: ['a'], modelId: null, createdAt: '2026-01-01T00:00:00.000Z', finishedAt: null,
    },
    members: [{ id: 'a', name: '甲' }],
    messages: [],
    turnActive: false,
    turn: { id: 'turn-1', revision: 8, state: 'idle' },
    ...overrides,
  } as MeetingDetailView;
}

function controller(): StageController {
  return { applyDirection: vi.fn(), clearSpeech: vi.fn() } as unknown as StageController;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('舞台详情请求代际', () => {
  it('迟到的旧 finished 不能结束会议或停止后续轮询', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    let poll: (() => void) | undefined;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 5000 && typeof handler === 'function') {
        poll = handler as () => void;
        return 1;
      }
      return originalSetInterval(handler, timeout);
    }) as unknown as typeof window.setInterval);
    server.use(http.get('/api/meetings/:id/events', () => new Response(new ReadableStream({ start() {} }))));

    let resolveOld!: (value: MeetingDetailView) => void;
    const oldFinished = detail({
      meeting: { ...detail().meeting, status: 'finished', mode: 'manual', autoRounds: 0 },
    });
    const auto = detail({
      meeting: { ...detail().meeting, mode: 'auto', autoRounds: 3 },
    });
    api.get
      .mockResolvedValueOnce(detail())
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce(auto)
      .mockResolvedValueOnce(auto);

    const { result, unmount } = renderHook(() => useMeetingStage('m1', controller()));
    await waitFor(() => expect(result.current.status).toBe('active'));
    await act(async () => { poll?.(); await Promise.resolve(); });
    await act(async () => { poll?.(); await Promise.resolve(); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(result.current.mode).toBe('auto');
    expect(result.current.autoRounds).toBe(3);

    await act(async () => {
      resolveOld(oldFinished);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.status).toBe('active');
    expect(result.current.mode).toBe('auto');
    await act(async () => { poll?.(); await Promise.resolve(); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
    expect(result.current.status).toBe('active');
    unmount();
  });
});
