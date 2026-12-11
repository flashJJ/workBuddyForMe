// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDetailView } from '@wbfm/shared/types';
import { useMeetingRoom } from '../use-meeting-room';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiGet: api.get,
    apiPost: api.post,
    apiSend: api.send,
    withManagedHeaders: () => ({}),
  };
});
vi.mock('@/components/common/toast', () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }),
}));

function detail(overrides: Partial<MeetingDetailView> = {}): MeetingDetailView {
  return {
    meeting: {
      id: 'm1', topic: '同步测试', status: 'active', mode: 'manual', autoRounds: 0,
      memberIds: ['a'], modelId: null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    },
    members: [{ id: 'a', name: '甲' }],
    messages: [],
    turnActive: false,
    turn: { id: 'turn', meetingId: 'm1', state: 'idle', revision: 4, requestId: null, startedAt: null, endedAt: null },
    ...overrides,
  } as MeetingDetailView;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  api.get.mockReset();
  api.post.mockReset();
  api.send.mockReset();
});

describe('会场详情请求代际', () => {
  it('重连前重新校准详情；校准确认 finished 后停止消费并退出', async () => {
    vi.useFakeTimers();
    const first = new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } });
    const second = new ReadableStream<Uint8Array>({ start() {} });
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(first, { status: 200 }))
      .mockResolvedValueOnce(new Response(second, { status: 200 }));
    const finished = detail({
      meeting: { ...detail().meeting, status: 'finished' },
      turn: { ...detail().turn!, state: 'idle', revision: 5 },
    });
    api.get.mockResolvedValueOnce(detail()).mockResolvedValueOnce(detail()).mockResolvedValueOnce(finished);
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(result.current.state.connection).toBe('offline');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('首载慢于轮询时由成功的轮询引导 SSE，迟到的首载不会建第二条流', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.useFakeTimers();
    let resolveInitial!: (value: MeetingDetailView) => void;
    api.get
      .mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }))
      .mockResolvedValueOnce(detail());
    const stream = new ReadableStream<Uint8Array>({ start() {} });
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(stream, { status: 200 }));
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await act(async () => { await Promise.resolve(); });

    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(result.current.state.snapshotReady).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveInitial(detail());
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('迟到的旧 finished 详情不能覆盖新模式，也不能停止后续轮询', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.useFakeTimers();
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
    const stream = new ReadableStream<Uint8Array>({ start() {} });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(stream, { status: 200 }));
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(result.current.state.meeting).toMatchObject({ status: 'active', mode: 'auto', autoRounds: 3 });

    await act(async () => {
      resolveOld(oldFinished);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.state.meeting).toMatchObject({ status: 'active', mode: 'auto', autoRounds: 3 });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.get).toHaveBeenCalledTimes(4);
    expect(result.current.state.meeting).toMatchObject({ mode: 'auto', autoRounds: 3 });
  });
});
