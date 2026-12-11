// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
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
      id: 'm1',
      topic: '同步测试',
      status: 'active',
      mode: 'manual',
      autoRounds: 0,
      memberIds: ['a'],
      modelId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    members: [{ id: 'a', name: '甲' }],
    messages: [],
    turnActive: false,
    turn: {
      id: 'turn',
      meetingId: 'm1',
      state: 'idle',
      revision: 4,
      requestId: null,
      startedAt: null,
      endedAt: null,
    },
    ...overrides,
  } as MeetingDetailView;
}

function sseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  api.get.mockReset();
  api.post.mockReset();
  api.send.mockReset();
});

describe('会场页详情校准与幂等提交', () => {
  it('可见时每 5 秒合并新详情，旧 revision 不回退，终态不被旧 active 快照复活', async () => {
    vi.useFakeTimers();
    let emit!: (chunk: Uint8Array) => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        emit = (chunk) => controller.enqueue(chunk);
      },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(stream, { status: 200 }));
    api.get
      .mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(detail({ turnActive: true, turn: { ...detail().turn!, state: 'running', revision: 3 } }))
      .mockResolvedValueOnce(
        detail({
        meeting: { ...detail().meeting, status: 'finished' },
        turnActive: false,
        turn: { ...detail().turn!, state: 'idle', revision: 5 },
        }),
      )
      .mockResolvedValue(detail({ turnActive: true, turn: { ...detail().turn!, state: 'running', revision: 4 } }));

    const { result } = renderHook(() => useMeetingRoom('m1'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.state.turn?.revision).toBe(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(result.current.state.turn).toMatchObject({ revision: 4, active: false });

    await act(async () => {
      emit(sseEvent('meeting_turn_state', { revision: 5, state: 'idle' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(result.current.state.meeting?.status).toBe('finished');

    // 终态后轮询停止，且迟到的 active SSE 不能复活会议。
    const callsAfterFinish = api.get.mock.calls.length;
    await act(async () => {
      emit(sseEvent('meeting_status', { status: 'active', mode: 'manual', autoRounds: 0 }));
    });
    expect(result.current.state.meeting?.status).toBe('finished');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(api.get).toHaveBeenCalledTimes(callsAfterFinish);
    vi.restoreAllMocks();
  });

  it('初始详情已结束时不建立 SSE', async () => {
    api.get.mockResolvedValue(
      detail({
        meeting: { ...detail().meeting, status: 'finished' },
      }),
    );
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await waitFor(() => expect(result.current.state.loading).toBe(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.state.connection).toBe('offline');
  });

  it('sendTurn 携带 clientRequestId，成功后的下一次主动发送使用新键', async () => {
    api.get.mockResolvedValue(detail());
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    api.post.mockResolvedValue({ ok: true });
    api.send.mockResolvedValue({ ok: true });
    let resolvePost!: (value: unknown) => void;
    api.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        }),
    );
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await waitFor(() => expect(result.current.state.loading).toBe(false));

    let sending!: Promise<unknown>;
    await act(async () => {
      sending = result.current.sendTurn('@甲 请说', 'manual');
      await Promise.resolve();
    });
    const firstId = api.post.mock.calls[0]?.[1]?.clientRequestId;
    expect(firstId).toBeTruthy();
    expect(api.post.mock.calls[0]?.[1]?.content).toBe('@甲 请说');

    // 未决提交使用同一个幂等键；成功后下一次主动发送应使用新键。
    await act(async () => {
      resolvePost({ ok: true });
      await sending;
    });
    await act(async () => {
      await result.current.sendTurn('第二次', 'manual');
    });
    const secondId = api.post.mock.calls[1]?.[1]?.clientRequestId;
    expect(secondId).toBeTruthy();
    expect(secondId).not.toBe(firstId);
    expect(api.post).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it('轮询确认同 revision 已结束时清理 delta/回忆残影，旧 running 快照则保留', async () => {
    vi.useFakeTimers();
    let emit!: (chunk: Uint8Array) => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        emit = (chunk) => controller.enqueue(chunk);
      },
    });
    const running = detail({
      turnActive: true,
      turn: { ...detail().turn!, state: 'running', revision: 5 },
    });
    const idle = detail({
      turnActive: false,
      turn: { ...detail().turn!, state: 'idle', revision: 5 },
    });
    api.get.mockResolvedValueOnce(running).mockResolvedValue(idle);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(stream, { status: 200 }));
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      emit(sseEvent('meeting_delta', { speakerId: 'a', content: '未完成文本' }));
      emit(sseEvent('meeting_story_recall', { speakerId: 'a', phase: 'searching', kind: 'story' }));
    });
    expect(result.current.state.speaking?.text).toBe('未完成文本');
    expect(result.current.state.recall?.phase).toBe('searching');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(result.current.state.turn).toMatchObject({ revision: 5, active: false });
    expect(result.current.state.speaking).toBeNull();
    expect(result.current.state.recall).toBeNull();
  });

  it('停止本轮复用 stop-turn，不调用结束或打断会议接口', async () => {
    api.get.mockResolvedValue(detail({ turnActive: true }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    api.post.mockResolvedValue({ stopped: true });
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await waitFor(() => expect(result.current.state.loading).toBe(false));

    await act(async () => {
      await result.current.stopTurn();
    });
    expect(api.post).toHaveBeenCalledWith('/api/meetings/m1/stop-turn');
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('发送失败后重试沿用同一 requestId，成功后的下一次发送才换新键', async () => {
    api.get.mockResolvedValue(detail());
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    api.post.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await waitFor(() => expect(result.current.state.loading).toBe(false));

    await expect(result.current.sendTurn('同一草稿', 'manual')).rejects.toThrow('response lost');
    const firstId = api.post.mock.calls[0]?.[1]?.clientRequestId;
    await result.current.sendTurn('同一草稿', 'manual');
    expect(api.post.mock.calls[1]?.[1]?.clientRequestId).toBe(firstId);

    await result.current.sendTurn('下一句', 'manual');
    expect(api.post.mock.calls[2]?.[1]?.clientRequestId).toBeTruthy();
    expect(api.post.mock.calls[2]?.[1]?.clientRequestId).not.toBe(firstId);
  });

  it('中断重放不是成功：下一次同草稿发送使用新 requestId', async () => {
    api.get.mockResolvedValue(detail());
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    api.post.mockResolvedValueOnce({ interrupted: true }).mockResolvedValueOnce({ triggered: true });
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await waitFor(() => expect(result.current.state.loading).toBe(false));

    await expect(result.current.sendTurn('同一草稿', 'manual')).resolves.toMatchObject({ interrupted: true });
    const firstId = api.post.mock.calls[0]?.[1]?.clientRequestId;
    await result.current.sendTurn('同一草稿', 'manual');
    expect(api.post.mock.calls[1]?.[1]?.clientRequestId).toBeTruthy();
    expect(api.post.mock.calls[1]?.[1]?.clientRequestId).not.toBe(firstId);
  });

  it('失败后修改内容会使用新 requestId，避免旧幂等结果吞掉新内容', async () => {
    api.get.mockResolvedValue(detail());
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    api.post.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useMeetingRoom('m1'));
    await waitFor(() => expect(result.current.state.loading).toBe(false));

    await expect(result.current.sendTurn('原稿', 'manual')).rejects.toThrow('response lost');
    const firstId = api.post.mock.calls[0]?.[1]?.clientRequestId;
    await result.current.sendTurn('改稿', 'manual');
    expect(api.post.mock.calls[1]?.[1]).toMatchObject({
      content: '改稿',
    });
    expect(api.post.mock.calls[1]?.[1]?.clientRequestId).not.toBe(firstId);
  });
});
