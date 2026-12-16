// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunStreamHandlers } from '@/features/agent-collab/use-agent-run-stream';
import { transferableAbortController } from 'node:util';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { useAgentTaskTurn, type AgentTaskTurnParams } from '../use-agent-task-turn';

const server = setupMsw();
// jsdom 的 AbortSignal 与 Node/undici 不是同一实现，MSW 拦截会因 instanceof 校验失败
const nodeAbort = transferableAbortController();
const stubNodeAbort = () => {
  vi.stubGlobal('AbortController', nodeAbort.constructor);
  vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);
};
stubNodeAbort();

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

function jsonOk(data: unknown): ReturnType<typeof HttpResponse.json> {
  return HttpResponse.json({ success: true, data });
}
type TestResponse = ReturnType<typeof jsonOk>;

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
  stubNodeAbort();
  vi.restoreAllMocks();
});

describe('useAgentTaskTurn reset 代际', () => {
  it('run POST 未决时 reset：不启动旧 SSE，不写终态；run 晚到后尽力取消', async () => {
    let resolveRun!: (response: TestResponse) => void;
    const runResponse = new Promise<TestResponse>((resolve) => { resolveRun = resolve; });
    const calls: string[] = [];
    server.use(
      http.post('*/api/agent/runs', async () => {
        calls.push('runs');
        return await runResponse;
      }),
      http.post('*/api/agent/runs/run-old/cancel', () => {
        calls.push('cancel');
        return jsonOk({});
      }),
    );
    const params = makeParams();
    const { result } = renderHook(() => useAgentTaskTurn(params));
    let starting!: Promise<void>;

    act(() => { starting = result.current.start('旧任务'); });
    await waitFor(() => expect(calls).toEqual(['runs']));
    act(() => result.current.reset());
    await act(async () => {
      resolveRun(jsonOk(run('run-old')));
      await starting;
    });

    expect(mocks.start).not.toHaveBeenCalled();
    expect(params.patchAssistant).not.toHaveBeenCalled();
    expect(params.onSettled).not.toHaveBeenCalled();
    await waitFor(() => expect(calls).toContain('cancel'));
  });

  it('SSE 中 reset 后迟到授权帧/streaming 不重新打开旧弹窗或状态', async () => {
    server.use(http.post('*/api/agent/runs', () => jsonOk(run('run-old'))));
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
    let resolveDetail!: (response: TestResponse) => void;
    const detailResponse = new Promise<TestResponse>((resolve) => { resolveDetail = resolve; });
    const detailGets: string[] = [];
    server.use(
      http.post('*/api/agent/runs', () => jsonOk(run('run-old'))),
      http.get('*/api/agent/runs/run-old', async () => {
        detailGets.push('detail');
        return await detailResponse;
      }),
    );
    const params = makeParams();
    const { result } = renderHook(() => useAgentTaskTurn(params));
    let starting!: Promise<void>;

    await act(async () => { starting = result.current.start('旧任务'); });
    await waitFor(() => expect(detailGets).toContain('detail'));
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
