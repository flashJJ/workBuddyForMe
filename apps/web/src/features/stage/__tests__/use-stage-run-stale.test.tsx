// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStageRun } from '../stage-runtime/use-stage-run';
import type { StageController } from '../stage-runtime/use-stage-controller';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: api.get };
});

function controller(): StageController {
  return {
    applyDirection: vi.fn(),
    clearSpeech: vi.fn(),
    setRunStatus: vi.fn(),
  } as unknown as StageController;
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function controlledStream() {
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) { streamController = value; },
  });
  const encoder = new TextEncoder();
  return {
    response: new Response(stream, { status: 200 }),
    emit(events: string) {
      streamController.enqueue(encoder.encode(events));
    },
    close() {
      streamController.close();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('useStageRun 旧订阅异步边界', () => {
  it('r1 切到 r2 后，旧流同批 delta/done/error 不得 apply、清语音或改状态', async () => {
    const oldStream = controlledStream();
    const newStream = controlledStream();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/r1/') ? oldStream.response : newStream.response);
    const stage = controller();
    const { rerender, unmount } = renderHook(({ runId }) => useStageRun(runId, stage), {
      initialProps: { runId: 'r1' },
    });
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenCalledWith('running'));

    rerender({ runId: 'r2' });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenLastCalledWith('running'));
    vi.mocked(stage.applyDirection).mockClear();
    vi.mocked(stage.clearSpeech).mockClear();
    vi.mocked(stage.setRunStatus).mockClear();

    await act(async () => {
      oldStream.emit([
        sse('agent_delta', { runId: 'r1', role: 'executor', content: 'late' }),
        sse('done', { runId: 'r1' }),
        sse('error', { runId: 'r1', message: 'late error' }),
      ].join(''));
      await Promise.resolve();
    });

    expect(stage.applyDirection).not.toHaveBeenCalled();
    expect(stage.clearSpeech).not.toHaveBeenCalled();
    expect(stage.setRunStatus).not.toHaveBeenCalled();
    unmount();
  });

  it('卸载后迟到终帧不得清语音或落 failed/done', async () => {
    const stream = controlledStream();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(stream.response);
    const stage = controller();
    const { unmount } = renderHook(() => useStageRun('r1', stage));
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenCalledWith('running'));
    unmount();
    vi.mocked(stage.applyDirection).mockClear();
    vi.mocked(stage.clearSpeech).mockClear();
    vi.mocked(stage.setRunStatus).mockClear();

    await act(async () => {
      stream.emit(sse('done', { runId: 'r1' }) + sse('error', { runId: 'r1' }));
      await Promise.resolve();
    });

    expect(stage.applyDirection).not.toHaveBeenCalled();
    expect(stage.clearSpeech).not.toHaveBeenCalled();
    expect(stage.setRunStatus).not.toHaveBeenCalled();
  });

  it('流关闭后的旧 run 状态响应在切 run 后不得覆盖新状态', async () => {
    const oldStream = controlledStream();
    const newStream = controlledStream();
    let resolveStatus!: (value: { status: string }) => void;
    api.get.mockImplementationOnce(() => new Promise((resolve) => { resolveStatus = resolve; }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/r1/') ? oldStream.response : newStream.response);
    const stage = controller();
    const { rerender, unmount } = renderHook(({ runId }) => useStageRun(runId, stage), {
      initialProps: { runId: 'r1' },
    });
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenCalledWith('running'));
    await act(async () => { oldStream.close(); await Promise.resolve(); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));

    rerender({ runId: 'r2' });
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenLastCalledWith('running'));
    vi.mocked(stage.setRunStatus).mockClear();
    await act(async () => {
      resolveStatus({ status: 'done' });
      await Promise.resolve();
    });

    expect(stage.setRunStatus).not.toHaveBeenCalledWith('done');
    unmount();
  });

  it('v7.71 U6-1：切 run 重置适配器 seq，新 run 首句从 seq 1 开始', async () => {
    const oldStream = controlledStream();
    const newStream = controlledStream();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/r1/') ? oldStream.response : newStream.response);
    const stage = controller();
    const { rerender, unmount } = renderHook(({ runId }) => useStageRun(runId, stage), {
      initialProps: { runId: 'r1' },
    });
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenCalledWith('running'));
    await act(async () => {
      oldStream.emit(
        sse('agent_delta', { runId: 'r1', role: 'planner', content: '旧场第一句' }) +
          sse('agent_delta', { runId: 'r1', role: 'planner', content: '旧场第二句' }),
      );
      await Promise.resolve();
    });
    const oldSpeech = vi.mocked(stage.applyDirection).mock.calls
      .map((call) => call[0])
      .filter((direction) => direction.t === 'speech');
    expect(oldSpeech.at(-1)).toMatchObject({ seq: 2 });

    rerender({ runId: 'r2' });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(stage.setRunStatus).toHaveBeenLastCalledWith('running'));
    vi.mocked(stage.applyDirection).mockClear();
    await act(async () => {
      newStream.emit(sse('agent_delta', { runId: 'r2', role: 'planner', content: '新场第一句' }));
      await Promise.resolve();
    });
    const newSpeech = vi.mocked(stage.applyDirection).mock.calls
      .map((call) => call[0])
      .filter((direction) => direction.t === 'speech');
    expect(newSpeech[0]).toMatchObject({ slot: 'left', text: '新场第一句', seq: 1 });
    unmount();
  });
});
