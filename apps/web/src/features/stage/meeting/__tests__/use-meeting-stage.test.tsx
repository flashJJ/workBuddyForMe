// @vitest-environment jsdom
import { transferableAbortController } from 'node:util';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { delay, http, setupMsw } from '@wbfm/ai/testing/msw';
import type { MeetingDetailView, MeetingMessageRecord } from '@wbfm/shared/types';
import { adaptMeetingFrame, createMeetingAdapterState } from '@wbfm/core/stage-client';
import { dispatchMeetingDirections, useMeetingStage } from '../../stage-view/use-meeting-stage';
import type { StageController } from '../../stage-runtime/use-stage-controller';

const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: api.get };
});

setupMsw([
  http.get('/api/meetings/:id/events', async () => {
    await delay('infinite');
    return new Response(null, { status: 204 });
  }),
]);

const message: MeetingMessageRecord = {
  id: 'msg-1', meetingId: 'm1', seq: 1, speakerKind: 'assistant', speakerId: 'a',
  speakerName: '甲', content: '保留这条字幕', emotionTag: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const detail: MeetingDetailView = {
  meeting: {
    id: 'm1', topic: '会议剧场', status: 'active', mode: 'manual', autoRounds: 0,
    memberIds: ['a', 'b'], modelId: null, createdAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
  },
  members: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }],
  messages: [message],
  turnActive: true,
  turn: { id: 'turn-1', revision: 7, state: 'running' },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function controller(): StageController {
  return { applyDirection: vi.fn(), clearSpeech: vi.fn() } as unknown as StageController;
}

describe('useMeetingStage 详情校准', () => {
  it('后台轮询失败保留最后可读快照，不清空消息和 turn 状态', async () => {
    api.get.mockResolvedValueOnce(detail).mockRejectedValueOnce(new Error('offline'));
    let poll: (() => void) | undefined;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 5000 && typeof handler === 'function') {
        poll = handler as () => void;
        return 1;
      }
      return originalSetInterval(handler, timeout);
    }) as unknown as typeof window.setInterval);
    const { result, unmount } = renderHook(() => useMeetingStage('m1', controller()));
    await waitFor(() => expect(result.current.status).toBe('active'));
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.turnBusy).toBe(true);
    expect(poll).toBeTypeOf('function');

    await act(async () => {
      poll?.();
      await Promise.resolve();
    });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });

    expect(result.current.status).toBe('active');
    expect(result.current.messages).toEqual([message]);
    expect(result.current.turnBusy).toBe(true);
    expect(result.current.idleRevision).toBe(7);
    unmount();
  });

  it('SSE 异常结束后暂停发送并补拉详情；下一次可见轮询成功后清除标记', async () => {
    let poll: (() => void) | undefined;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 5000 && typeof handler === 'function') {
        poll = handler as () => void;
        return 1;
      }
      return originalSetInterval(handler, timeout);
    }) as unknown as typeof window.setInterval);
    const abortedStream = new ReadableStream<Uint8Array>({
      start(controller) { controller.error(new Error('network lost')); },
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(abortedStream, { status: 200 }));
    api.get
      .mockResolvedValueOnce(detail)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...detail, turnActive: false, turn: { ...detail.turn!, state: 'idle', revision: 8 } });
    const { result } = renderHook(() => useMeetingStage('m1', controller()));
    await waitFor(() => expect(result.current.status).toBe('active'));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(result.current.needsCalibration).toBe(true);
    expect(result.current.snapshotReady).toBe(true);
    expect(result.current.messages).toEqual([message]);

    await act(async () => { poll?.(); await Promise.resolve(); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.needsCalibration).toBe(false));
    expect(result.current.turnBusy).toBe(false);
    expect(result.current.idleRevision).toBe(8);
    vi.restoreAllMocks();
  });

  it('首次详情失败只标记 loadError，后续 active 轮询可恢复，不被终态 guard 锁死', async () => {
    let poll: (() => void) | undefined;
    const originalSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((handler: TimerHandler, timeout?: number) => {
      if (timeout === 5000 && typeof handler === 'function') {
        poll = handler as () => void;
        return 1;
      }
      return originalSetInterval(handler, timeout);
    }) as unknown as typeof window.setInterval);
    api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(detail);
    const { result } = renderHook(() => useMeetingStage('m1', controller()));
    await waitFor(() => expect(result.current.loadError).toBe(true));
    expect(result.current.status).toBe('connecting');
    expect(result.current.snapshotReady).toBe(false);
    expect(result.current.messages).toEqual([]);

    await act(async () => { poll?.(); await Promise.resolve(); });
    await waitFor(() => expect(result.current.status).toBe('active'));
    expect(result.current.loadError).toBe(false);
    expect(result.current.snapshotReady).toBe(true);
    expect(result.current.messages).toEqual([message]);
  });

  it('每次渲染都是新 controller 时不循环下发 cast；覆盖变化只更新一次', async () => {
    api.get.mockResolvedValue(detail);
    const applyDirection = vi.fn();
    const { result, rerender } = renderHook(
      ({ overrides, nonce }) => {
        // 模拟真实 useStageController：每次父/自身渲染返回新对象。
        const stageController = { ...controller(), applyDirection } as StageController;
        return { ...useMeetingStage('m1', stageController, overrides), nonce };
      },
      { initialProps: { overrides: { left: 'vrm:builtin:feibi' } as Record<'left', string>, nonce: 0 } },
    );
    await waitFor(() => expect(result.current.cast).toHaveLength(2));
    expect(result.current.cast[0]?.avatarModelId).toBe('vrm:builtin:feibi');
    const callsAfterInitial = applyDirection.mock.calls.length;
    expect(callsAfterInitial).toBeGreaterThan(0);

    rerender({ overrides: { left: 'vrm:builtin:feibi' }, nonce: 1 });
    await act(async () => { await Promise.resolve(); });
    expect(applyDirection).toHaveBeenCalledTimes(callsAfterInitial);

    rerender({ overrides: { left: 'vrm:custom:new-look' }, nonce: 2 });
    await waitFor(() => expect(result.current.cast[0]?.avatarModelId).toBe('vrm:custom:new-look'));
    expect(applyDirection).toHaveBeenCalledTimes(callsAfterInitial + 1);
    const revision = result.current.idleRevision;
    const messages = result.current.messages;

    rerender({ overrides: { left: 'vrm:custom:new-look' }, nonce: 3 });
    await act(async () => { await Promise.resolve(); });
    expect(applyDirection).toHaveBeenCalledTimes(callsAfterInitial + 1);
    expect(result.current.idleRevision).toBe(revision);
    expect(result.current.messages).toBe(messages);
    expect(result.current.status).toBe('active');
  });

  it('开声后 B 的模型 delta 不抢占仍在播放的 A 席；关声后恢复字幕方向', () => {
    const adapter = createMeetingAdapterState([
      { id: 'a', name: '甲' },
      { id: 'b', name: '乙' },
    ]);
    const apply = vi.fn();
    const frame = (speakerId: string, text: string) => ({
      event: 'meeting_delta' as const,
      data: { meetingId: 'm1', speakerId, content: text },
    });

    const aDirections = adaptMeetingFrame(adapter, frame('a', 'A 正在生成'));
    dispatchMeetingDirections(aDirections, false, apply);
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ t: 'speech', slot: 'left' }));

    apply.mockClear();
    const bDirections = adaptMeetingFrame(adapter, frame('b', 'B 不能抢 A 的播放'));
    dispatchMeetingDirections(bDirections, true, apply);
    expect(bDirections).toEqual([expect.objectContaining({ t: 'speech', slot: 'right' })]);
    expect(apply).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'speech' }));

    apply.mockClear();
    dispatchMeetingDirections(bDirections, false, apply);
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ t: 'speech', slot: 'right' }));
  });

  it('检索阶段保留 knowledge/story 来源，旧事件缺省为 story', async () => {
    let emit!: (chunk: Uint8Array) => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        emit = (chunk) => controller.enqueue(chunk);
      },
    });
    api.get.mockResolvedValue(detail);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(stream, { status: 200 }));
    const { result, unmount } = renderHook(() => useMeetingStage('m1', controller()));
    await waitFor(() => expect(result.current.status).toBe('active'));
    const event = (kind?: 'story' | 'knowledge') => new TextEncoder().encode(
      `event: meeting_story_recall\ndata: ${JSON.stringify({ meetingId: 'm1', speakerId: 'a',
        phase: 'searching', ...(kind ? { kind } : {}) })}\n\n`,
    );
    await act(async () => { emit(event('knowledge')); });
    await waitFor(() => expect(result.current.recall).toMatchObject({ kind: 'knowledge' }));
    await act(async () => { emit(event()); });
    await waitFor(() => expect(result.current.recall).toMatchObject({ kind: 'story' }));
    unmount();
  });
});
