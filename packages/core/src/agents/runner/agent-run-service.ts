import { createAgentRunRepository, createTaskRunCheckpointRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { AGENT_BUDGET_DEFAULTS } from '@wbfm/shared/schemas';
import { createPlanGateRegistry, createRunContextExtras } from './agent-run-context';
import { createRunControls } from './agent-run-controls';
import type { RunEventBus } from '../runtime/run-event-bus';
import { PendingObserverRegistry } from '../runtime/observer-registry';
import type { AgentRunEvent } from './agent-runner';
import { createRunLauncher, type ActiveRunEntry } from './service/agent-run-launch';
import type {
  AgentRunService,
  AgentRunServiceDeps,
  AgentRunStartParams,
} from './agent-run-service-types';

/**
 * v1.4 协作运行管理服务：
 * 把 createAgentRunner 包装为可外部急停的服务，维护进程内
 * Map<runId, AbortController>；客户端断线 → clientSignal 联动 abort。
 * 角色客户端经 provider 端口解析（M2 注入真实模型与 executor 通道，
 * M3 Flow agent 节点经 startFlowNode 传入节点级覆盖）。
 *
 * v1.9 M2：每个活跃 run 挂只读事件总线，舞台作为第二客户端 observe() 续看，
 * 不拥有生命周期、断线不 abort（队列所有方在主会话）。
 */

export type {
  AgentClientOverrides,
  AgentClientsProvider,
  AgentPlanContextResolver,
  AgentRunOwnedParams,
  AgentRunService,
  AgentRunServiceDeps,
  AgentRunStartParams,
  AgentTaskContextResolver,
  FlowNodeStartParams,
} from './agent-run-service-types';

export function createAgentRunService(deps: AgentRunServiceDeps): AgentRunService {
  const repo = createAgentRunRepository(deps.db);
  const checkpoints = createTaskRunCheckpointRepository(deps.db);
  const active = new Map<string, ActiveRunEntry>();
  const planGates = createPlanGateRegistry();
  const extras = createRunContextExtras(deps, checkpoints);
  const controls = createRunControls({
    repo,
    checkpoints,
    resolvePlanGate: (runId, decision) => planGates.resolve(runId, decision),
  });
  /** 先开窗等 owner 的舞台观察者队列（原子挂接，不丢第一帧） */
  const pendingObservers = new PendingObserverRegistry<RunEventBus<AgentRunEvent>>();
  const { prepare, launch } = createRunLauncher({
    deps,
    repo,
    checkpoints,
    active,
    planGates,
    pendingObservers,
  });

  return {
    async start(params: AgentRunStartParams): Promise<AsyncGenerator<AgentRunEvent>> {
      const run = repo.getById(params.run.id);
      if (!run) throw ApiError.notFound('协作运行', params.run.id);
      if (active.has(run.id)) throw ApiError.conflict('协作事件流已被订阅，请勿重复打开');
      if (run.status !== 'running') {
        throw ApiError.conflict(`协作已终态（${run.status}），不能再次启动`);
      }
      const prepared = await prepare({ run, clientSignal: params.clientSignal });
      return launch(run, prepared, await extras.resolve(run));
    },

    async startOwned(params) {
      const existing = active.get(params.run.id);
      if (existing) return existing.bus.subscribe();
      const run = repo.getById(params.run.id);
      if (!run) throw ApiError.notFound('协作运行', params.run.id);
      if (run.status !== 'running') {
        throw ApiError.conflict(`协作已终态（${run.status}），不能再次启动`);
      }
      const prepared = await prepare({ run });
      repo.setLease(
        run.id,
        deps.ownerId ?? 'process',
        new Date(Date.now() + 90_000).toISOString(),
      );
      const gen = launch(run, prepared, await extras.resolve(run));
      void (async () => {
        try {
          for await (const _event of gen) {
            /* 服务端持有消费；观察者经总线接收 */
          }
        } catch {
          const latest = repo.getById(run.id);
          if (latest && latest.status === 'running') {
            try {
              repo.finalize(run.id, {
                status: 'failed',
                errorCode: 'AGENT_FAILED',
                errorMessage: '协作运行异常终止',
              });
            } catch {
              /* 已被取消/终态，忽略 */
            }
          }
        } finally {
          repo.clearLease(run.id);
          const latest = repo.getById(run.id);
          if (latest) deps.onComplete?.(latest);
        }
      })();
      return prepared.bus.subscribe();
    },

    async startFlowNode(params) {
      if (!deps.clientsProvider) {
        throw ApiError.notImplemented('多智能体协作通道未接通（agent 节点不可用）');
      }
      const goal = params.goal.trim();
      if (!goal) throw ApiError.validation('协作（agent）节点目标不能为空');
      const run = repo.create({
        assistantId: params.assistantId ?? '',
        goal,
        conversationId: null,
        flowRunId: params.flowRunId,
        nodeExecutionId: params.nodeExecutionId,
        budget: { ...AGENT_BUDGET_DEFAULTS, ...params.budget },
      });
      const prepared = await prepare({
        run,
        overrides: {
          roleModelIds: params.roleModelIds,
          knowledgeBaseIds: params.knowledgeBaseIds,
          ...(params.toolGate ? { toolGate: params.toolGate } : {}),
        },
        clientSignal: params.signal,
      });
      const events = launch(run, prepared, {
        availableToolScopes: params.toolScopes,
        knowledgeBaseHints: params.knowledgeBaseIds.map((id) => ({ id, name: id })),
        // Flow 节点无交互面：计划确认一律跳过，避免无人应答挂死
        planReview: false,
      });
      return { runId: run.id, events };
    },

    resolvePlan(runId, decision) {
      return controls.resolvePlan(runId, decision);
    },

    resume(runId) {
      return controls.resume(runId, (run) => this.startOwned({ run }));
    },

    cancel(runId) {
      const run = repo.getById(runId);
      if (!run) throw ApiError.notFound('协作运行', runId);
      const entry = active.get(runId);
      if (entry) {
        entry.abort.abort();
        return true;
      }
      if (run.status !== 'running') {
        throw ApiError.conflict(`协作已终态（${run.status}），无法取消`);
      }
      // running 但事件流尚未接通（急停早于 SSE 建连，生产模式常见竞态）：
      // 直接落 cancelled，避免运行永久孤儿；迟到的 GET /events 会因状态机拒绝启动
      repo.finalize(runId, {
        status: 'cancelled',
        errorCode: 'AGENT_CANCELLED',
        errorMessage: '用户取消',
      });
      // 唤醒等待开窗的舞台观察者，让其回落终态回放而非等满超时
      pendingObservers.fail(runId);
      return true;
    },

    stopAll() {
      const count = active.size;
      for (const entry of active.values()) entry.abort.abort();
      return count;
    },

    isActive(runId) {
      return active.has(runId);
    },

    activeRunIds() {
      return [...active.keys()];
    },

    observe(runId, sinceSeq) {
      const entry = active.get(runId);
      if (!entry) return null;
      return sinceSeq && sinceSeq > 1 ? entry.bus.subscribeFrom(sinceSeq) : entry.bus.subscribe();
    },

    async observeWhenReady(runId, waitMs) {
      const bus = await pendingObservers.await(
        runId,
        waitMs,
        () => active.get(runId)?.bus,
      );
      return bus?.subscribe() ?? null;
    },

    hasClientsChannel() {
      return Boolean(deps.clientsProvider);
    },
  };
}
