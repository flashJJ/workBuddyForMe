import type {
  AgentRunView,
  FlowEventPayload,
  TaskEventPayload,
  TaskRunView,
  WorkflowRunView,
  WorkPlanView,
  WorkSignal,
  WorkSignalSnapshot,
} from '@wbfm/shared';
import { pruneWorkSignals, sortWorkSignals } from '@wbfm/shared';
import { createRunEventBus, type RunEventBus } from '../agents/runtime/run-event-bus';
import type { AgentRunEvent } from '../agents/runner/agent-runner';
import type { ApprovalRegistry } from './approval-registry';
import { applyAgentEvent } from './map-agent';
import { applyFlowEvent } from './map-flow';
import { applyTaskEvent } from './map-task';
import { applyPlanSignal } from './map-plan';

export interface WorkSignalHub {
  /** taskRunner 事件回调（非 task 事件自动忽略） */
  ingestTask(run: TaskRunView, event: { event: string; data: unknown }): void;
  ingestFlow(run: WorkflowRunView, event: FlowEventPayload, title: string): void;
  ingestAgent(run: AgentRunView, event: AgentRunEvent): void;
  /** v2.8：计划进度（source=chat；draft/pending_review 忽略） */
  ingestPlan(plan: WorkPlanView): void;
  /** v2.11：外部代理运行的信号（由运行服务构造） */
  ingestSubagent(signal: WorkSignal): void;
  snapshot(): WorkSignalSnapshot;
  /** 订阅后续快照；调用方先发送 snapshot() 作为首帧 */
  subscribe(): AsyncIterable<WorkSignalSnapshot>;
  clear(): void;
  /** v7.35 M5：停止终态清理定时器并释放审批订阅（进程/测试关闭时调用） */
  dispose(): void;
}

export interface WorkSignalHubDeps {
  approvals: ApprovalRegistry;
}

const CLEANUP_INTERVAL_MS = 15_000;
const SNAPSHOT_BUFFER = 50;

/**
 * v2.7 运行工作信号 hub：
 * - 只存进程内最新信号，不落库（v2.9 事件日志另做）；
 * - 终态信号保留 60 秒供桌宠脉冲，定时清理；
 * - 审批变化也触发快照，桌宠与审批页共用同一 SSE。
 */
export function createWorkSignalHub({ approvals }: WorkSignalHubDeps): WorkSignalHub {
  let signals = new Map<string, WorkSignal>();
  let seq = 0;
  const bus: RunEventBus<WorkSignalSnapshot> = createRunEventBus({ maxBuffer: SNAPSHOT_BUFFER });

  const buildSnapshot = (): WorkSignalSnapshot => ({
    seq,
    generatedAt: new Date().toISOString(),
    signals: sortWorkSignals([...signals.values()], approvals.list()),
    approvals: approvals.list(),
  });

  const emit = () => {
    seq += 1;
    bus.publish(buildSnapshot());
  };

  const upsert = (next: WorkSignal | null) => {
    if (!next) return;
    signals.set(next.key, next);
    emit();
  };

  const unsubscribeApprovals = approvals.subscribe(emit);
  const timer = setInterval(() => {
    const pruned = pruneWorkSignals([...signals.values()]);
    if (pruned.length === signals.size) return;
    signals = new Map(pruned.map((signal) => [signal.key, signal]));
    emit();
  }, CLEANUP_INTERVAL_MS);
  timer.unref?.();

  return {
    dispose() {
      clearInterval(timer);
      if (typeof unsubscribeApprovals === 'function') unsubscribeApprovals();
    },
    ingestTask(run, event) {
      if (event.event !== 'task') return;
      upsert(applyTaskEvent(signals.get(`task:${run.id}`), run, event.data as TaskEventPayload));
    },

    ingestFlow(run, event, title) {
      upsert(applyFlowEvent(signals.get(`flow:${run.id}`), run, event, title));
    },

    ingestAgent(run, event) {
      upsert(applyAgentEvent(signals.get(`agent:${run.id}`), run, event));
    },

    ingestPlan(plan) {
      const signal = applyPlanSignal(plan, new Date().toISOString());
      if (signal) upsert(signal);
    },

    ingestSubagent(signal) {
      upsert(signal);
    },

    snapshot: buildSnapshot,
    subscribe: () => bus.subscribeLive(),
    clear() {
      signals.clear();
      approvals.clear();
      emit();
    },
  };
}

export type { WorkSignal, WorkSignalSnapshot };
