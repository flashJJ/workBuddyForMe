// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunStreamHandlers } from '@/features/agent-collab/use-agent-run-stream';
import { useAgentTaskTurn, type AgentTaskTurnParams } from '../use-agent-task-turn';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  graphPublish: vi.fn(),
  uiEmit: vi.fn(),
}));

vi.mock('@/lib/hooks/chat', () => ({
  useConversationMutations: () => ({ create: { mutateAsync: vi.fn() } }),
}));

vi.mock('@/features/agent-collab', () => ({
  useAgentRunStream: () => ({ start: mocks.start, stop: mocks.stop, streaming: false }),
  initAgentCard: () => ({ phase: 'running' }),
  reduceAgentFrame: (state: unknown) => state,
  mergeRunView: (state: unknown) => state,
}));

vi.mock('@/features/events/bus', () => ({
  uiTaskEventBus: { emit: mocks.uiEmit },
}));

vi.mock('@/features/run-graph', () => ({
  runGraphLiveBus: { publish: mocks.graphPublish },
}));

function jsonOk(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function run(id: string) {
  return { id, status: 'running', budget: { maxRounds: 3, maxSteps: 20, maxTotalTokens: 80000 } };
}

function makeParams(): AgentTaskTurnParams {
  return {
    assistantId: 'a1',
    conversationId: 'c1',
    onConversationCreated: vi.fn(),
    pushTurn: vi.fn(() => 'task-old'),
    patchAssistant: vi.fn(),
    onGateConfirm: vi.fn(),
    onSettled: vi.fn(),
  };
}

beforeEach(() => {
  mocks.start.mockReset();
  mocks.stop.mockReset();
  mocks.graphPublish.mockReset();
  mocks.uiEmit.mockReset();
  mocks.start.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useAgentTaskTurn reset 代际', () => {
  it('run POST 未决时 reset：不启动旧 SSE，不写终态；run 晚到后尽力取消', async () => {
    let resolveRun!: (response: Response) => void;
    const runResponse = new Promise<Response>((resolve) => { resolveRun = resolve; });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/agent/runs/run-old/cancel')) return jsonOk({});
      if (url.endsWith('/api/agent/runs')) return runResponse;
      return new Response('unmocked', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const params = makeParams();
    const { result } = renderHook(() => useAgentTaskTurn(params));
    let starting!: Promise<void>;

    act(() => { starting = result.current.start('旧任务'); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() => result.current.reset());
    await act(async () => {
      resolveRun(jsonOk(run('run-old')));
      await starting;
    });

    expect(mocks.start).not.toHaveBeenCalled();
    expect(params.patchAssistant).not.toHaveBeenCalled();
    expect(params.onSettled).not.toHaveBeenCalled();
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) =>
      String(input).endsWith('/api/agent/runs/run-old/cancel'))).toBe(true));
  });

  it('SSE 中 reset 后迟到授权帧/streaming 不重新打开旧弹窗或状态', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonOk(run('run-old'))));
    let handlers: AgentRunStreamHandlers | undefined;
    mocks.start.mockImplementation(async (_id: string, value: AgentRunStreamHandlers) => {
      handlers = value;
      await new Promise<void>(() => undefined);
    });
    const params = makeParams();
    const { result } = renderHook(() => useAgentTaskTurn(params));

    await act(async () => { void result.current.start('旧任务'); });
    await waitFor(() => expect(handlers).toBeTypeOf('object'));
    act(() => result.current.reset());
    mocks.graphPublish.mockClear();
    act(() => {
      handlers?.onStreamingChange?.(true);
      handlers?.onFrame?.({
        event: 'agent_tool_confirm',
        data: {
          callId: 'call-old', tool: 'write', permission: 'ask',
          argsSummary: '{}', taskScope: 'task',
        },
      } as never);
    });

    expect(params.onGateConfirm).not.toHaveBeenCalled();
    expect(result.current.streaming).toBe(false);
    expect(result.current.agentCards).toEqual({});
    expect(mocks.graphPublish).not.toHaveBeenCalled();
  });

  it('终态详情未决时 reset：晚到 done 不合并进新 live、不发成功事件', async () => {
    let resolveDetail!: (response: Response) => void;
    const detailResponse = new Promise<Response>((resolve) => { resolveDetail = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/agent/runs/run-old')) return detailResponse;
      return jsonOk(run('run-old'));
    }));
    const params = makeParams();
    const { result } = renderHook(() => useAgentTaskTurn(params));
    let starting!: Promise<void>;

    await act(async () => { starting = result.current.start('旧任务'); });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/agent/runs/run-old', expect.anything()));
    act(() => result.current.reset());
    await act(async () => {
      resolveDetail(jsonOk({ run: { ...run('run-old'), status: 'done', finalOutcome: { summary: '旧结果' } } }));
      await starting;
    });

    expect(params.patchAssistant).not.toHaveBeenCalled();
    expect(params.onSettled).not.toHaveBeenCalled();
    expect(mocks.uiEmit).not.toHaveBeenCalled();
  });
});
