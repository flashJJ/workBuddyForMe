// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import { useMeetingCommands } from '../use-meeting-commands';

const api = vi.hoisted(() => ({ post: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost: api.post, apiSend: api.send };
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('useMeetingCommands 生命周期', () => {
  it('409 回队等待，不作为普通错误提示', async () => {
    api.post.mockRejectedValueOnce(new ApiClientError('CONFLICT', 'busy', 409));
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useMeetingCommands({ meetingId: 'm1', active: true, serverBusy: false, onError }),
    );
    act(() => result.current.submit('追问'));
    await waitFor(() => expect(result.current.queued).toHaveLength(1));
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.sending).toBeNull();
  });

  it('网络错误后退避并最终停止自动重试，不形成紧密请求循环', async () => {
    vi.useFakeTimers();
    api.post.mockRejectedValue(new Error('network down'));
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useMeetingCommands({ meetingId: 'm1', active: true, serverBusy: false, onError }),
    );
    await act(async () => result.current.submit('重试消息'));
    await act(async () => { await Promise.resolve(); });
    expect(api.post).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.post.mock.calls.length).toBeLessThanOrEqual(2);
    vi.useRealTimers();
  });

  it('发送 POST 未决时停止：先等提交落定，再发 stop-turn', async () => {
    let resolveSend!: (value: { triggered: boolean }) => void;
    api.post
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSend = resolve; }))
      .mockResolvedValueOnce({ stopped: true });
    const { result } = renderHook(() =>
      useMeetingCommands({ meetingId: 'm1', active: true, serverBusy: false }),
    );
    act(() => result.current.submit('@A 请说'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));

    let stopping!: Promise<void>;
    act(() => { stopping = result.current.stopTurn(); });
    expect(result.current.stopping).toBe(true);
    expect(api.post).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSend({ triggered: true });
      await stopping;
    });
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[1]![0]).toContain('/stop-turn');
    expect(result.current.stopping).toBe(false);
  });

  it('同一路由切换 meetingId 清空旧队列并按新会议发送', async () => {
    api.post.mockResolvedValue({ triggered: false });
    const { result, rerender } = renderHook(
      ({ id, busy }) => useMeetingCommands({ meetingId: id, active: true, serverBusy: busy }),
      { initialProps: { id: 'm1', busy: true } },
    );
    act(() => result.current.submit('旧会议消息'));
    expect(result.current.queued).toHaveLength(1);
    rerender({ id: 'm2', busy: true });
    expect(result.current.queued).toHaveLength(0);
    act(() => result.current.submit('新会议消息'));
    rerender({ id: 'm2', busy: false });
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0]![0]).toContain('m2');
    expect(api.post.mock.calls[0]![1].content).toBe('新会议消息');
  });

  it('切换会议后旧在途 POST 迟到不清空新会议 sending/队列', async () => {
    let resolveOld!: (value: { triggered: boolean }) => void;
    let resolveNew!: (value: { triggered: boolean }) => void;
    api.post
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveNew = resolve; }));
    const { result, rerender } = renderHook(
      ({ id }) => useMeetingCommands({ meetingId: id, active: true, serverBusy: false }),
      { initialProps: { id: 'm1' } },
    );
    act(() => result.current.submit('旧在途'));
    await waitFor(() => expect(result.current.sending?.content).toBe('旧在途'));
    rerender({ id: 'm2' });
    expect(result.current.sending).toBeNull();
    act(() => result.current.submit('新在途'));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(result.current.sending?.content).toBe('新在途');
    await act(async () => { resolveOld({ triggered: true }); await Promise.resolve(); });
    expect(result.current.sending?.content).toBe('新在途');
    await act(async () => { resolveNew({ triggered: true }); await Promise.resolve(); });
    await waitFor(() => expect(result.current.sending).toBeNull());
  });

  it('切换会议后旧 POST 失败不触发新会议退避/错误提示', async () => {
    let rejectOld!: (error: Error) => void;
    api.post.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
    const onError = vi.fn();
    const { result, rerender } = renderHook(
      ({ id, busy }) => useMeetingCommands({ meetingId: id, active: true, serverBusy: busy, onError }),
      { initialProps: { id: 'm1', busy: false } },
    );
    act(() => result.current.submit('旧请求'));
    await waitFor(() => expect(result.current.sending?.content).toBe('旧请求'));
    rerender({ id: 'm2', busy: true });
    act(() => result.current.submit('新队列'));
    await act(async () => { rejectOld(new Error('network lost')); await Promise.resolve(); });
    expect(result.current.waitReason).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.queued.map((item) => item.content)).toEqual(['新队列']);
  });

  it('finish 清空待发送队列，终态 hook 不再提交', async () => {
    api.post.mockResolvedValue({});
    const { result, rerender } = renderHook(
      ({ active }) => useMeetingCommands({ meetingId: 'm1', active, serverBusy: true }),
      { initialProps: { active: true } },
    );
    act(() => result.current.submit('不发送'));
    await act(async () => { await result.current.finish(); });
    expect(result.current.queued).toHaveLength(0);
    rerender({ active: false });
    act(() => result.current.submit('终态'));
    expect(api.post).toHaveBeenCalledTimes(1); // 仅 finish，不发送排队内容
  });
});
