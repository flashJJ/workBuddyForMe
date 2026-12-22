import type { AgentRunRepository, TaskRunCheckpointRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { AgentRunView } from '@wbfm/shared/schemas';
import { createAgentRunner, type AgentRunEvent } from '../agent-runner';
import type { PlanGateRegistry } from '../agent-run-context';
import type { AgentClients } from '../runner-types';
import type { AgentClientOverrides, AgentRunServiceDeps } from '../agent-run-service-types';
import type { PendingObserverRegistry } from '../../runtime/observer-registry';
import { createRunEventBus, tapRunEvents, type RunEventBus } from '../../runtime/run-event-bus';
import { createSignalTapBus } from '../../runtime/signal-tap';

/**
 * v1.4/v1.9：协作运行启动协作（客户端解析、信号合并、事件总线、runner 组装与观察接入）。
 * 从 agent-run-service 拆出守行数门禁；生命周期、急停与续跑仍在服务主体。
 */

export interface ActiveRunEntry {
  abort: AbortController;
  bus: RunEventBus<AgentRunEvent>;
}

export interface PreparedRun {
  signal: AbortSignal;
  clients: AgentClients;
  bus: RunEventBus<AgentRunEvent>;
}

export interface LaunchExtra {
  availableToolScopes?: string[];
  knowledgeBaseHints?: { id: string; name: string }[];
  contextBlock?: string;
  /** Flow/无人值守入口显式关闭计划确认（无交互面） */
  planReview?: boolean;
}

/** 包装生成器：消费结束（正常/abort/throw）即注销活跃注册 */
function withCleanup<T, R>(
  runId: string,
  active: Map<string, ActiveRunEntry>,
  gen: AsyncGenerator<T, R>,
  onCleanup?: () => void,
): AsyncGenerator<T, R> {
  return (async function* () {
    try {
      return yield* gen;
    } finally {
      active.delete(runId);
      onCleanup?.();
    }
  })();
}

export function createRunLauncher(params: {
  deps: AgentRunServiceDeps;
  repo: AgentRunRepository;
  checkpoints: TaskRunCheckpointRepository;
  active: Map<string, ActiveRunEntry>;
  planGates: PlanGateRegistry;
  pendingObservers: PendingObserverRegistry<RunEventBus<AgentRunEvent>>;
}) {
  const { deps, repo, checkpoints, active, planGates, pendingObservers } = params;

  /** 解析客户端 + 信号合并的共用前置（失败回滚注册） */
  async function prepare(input: {
    run: AgentRunView;
    overrides?: AgentClientOverrides;
    clientSignal?: AbortSignal;
  }): Promise<PreparedRun> {
    if (!deps.clientsProvider) {
      throw ApiError.notImplemented('多智能体协作通道未接通');
    }
    const abort = new AbortController();
    const bus = createRunEventBus<AgentRunEvent>();
    active.set(input.run.id, { abort, bus });
    // 总线一登记即唤醒等待中的舞台观察者（在客户端解析 await 之前，绝不漏帧）
    pendingObservers.publish(input.run.id, bus);
    let clients: AgentClients;
    try {
      clients = await deps.clientsProvider({ run: input.run, overrides: input.overrides });
    } catch (error) {
      const entry = active.get(input.run.id);
      entry?.bus.close();
      active.delete(input.run.id);
      pendingObservers.fail(input.run.id);
      throw error;
    }
    const signal = input.clientSignal ? AbortSignal.any([input.clientSignal, abort.signal]) : abort.signal;
    return { signal, clients, bus };
  }

  /** 事件先广播给观察者再交 owner；终态关总线并注销活跃注册 */
  function own(
    run: AgentRunView,
    bus: RunEventBus<AgentRunEvent>,
    gen: AsyncGenerator<AgentRunEvent>,
  ) {
    const onEvent = deps.onEvent ? (event: AgentRunEvent) => deps.onEvent?.(run, event) : undefined;
    const inner = withCleanup(run.id, active, tapRunEvents(createSignalTapBus(bus, onEvent), gen), () =>
      planGates.release(run.id),
    );
    return inner;
  }

  /** 组装 runner 并接上观察总线 + 注销清理 */
  function launch(run: AgentRunView, prepared: PreparedRun, extra: LaunchExtra) {
    const gen = createAgentRunner({ repo, clients: prepared.clients, checkpoints }).run({
      runId: run.id,
      assistantId: run.assistantId,
      goal: run.goal,
      conversationId: run.conversationId,
      flowRunId: run.flowRunId,
      nodeExecutionId: run.nodeExecutionId,
      budget: run.budget,
      signal: prepared.signal,
      ...(extra.availableToolScopes ? { availableToolScopes: extra.availableToolScopes } : {}),
      ...(extra.knowledgeBaseHints ? { knowledgeBaseHints: extra.knowledgeBaseHints } : {}),
      ...(extra.contextBlock ? { contextBlock: extra.contextBlock } : {}),
      planReview: extra.planReview ?? (deps.planReviewEnabled ? deps.planReviewEnabled(run) : true),
      awaitPlanApproval: () => planGates.await(run.id),
    });
    return own(run, prepared.bus, gen);
  }

  return { prepare, launch };
}
