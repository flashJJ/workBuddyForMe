import {
  estimatePerformanceActionMs,
  sequenceDirectiveDurationMs,
  type PetPerformanceAction,
  type PetPerformanceRejection,
  type PetSequenceDirective,
} from '@wbfm/shared/schemas';
import type { PetDirectiveOutcome } from '../../execute';
import type { DirectiveActivityTree } from '../tree/activity-tree';

export type PetSequenceStepStatus = 'started' | 'completed' | 'failed' | 'aborted' | 'skipped';
export type PetSequenceFailurePolicy = 'abort' | 'degrade';

const TERMINAL_STEP_FAILURES: ReadonlySet<PetPerformanceRejection> = new Set([
  'cancelled', 'quiet', 'sleeping', 'dnd', 'busy', 'channel_offline', 'budget_exceeded',
]);

/** 子失败策略：默认旧语义 abort；degrade 仅跳过步骤级能力失败，不吞门控/取消/传输失败。 */
export function sequenceFailureDecision(
  outcome: Extract<PetDirectiveOutcome, { ok: false }>,
  policy: PetSequenceFailurePolicy = 'abort',
): 'abort' | 'degrade' {
  if (policy !== 'degrade' || outcome.status === 'aborted') return 'abort';
  return TERMINAL_STEP_FAILURES.has(outcome.reason) ? 'abort' : 'degrade';
}

export interface PetSequenceStepIntentTrace {
  intentId: string;
  channels: readonly string[];
}

export interface PetSequenceStepEvent {
  index: number;
  atMs: number;
  kind: PetPerformanceAction['kind'];
  status: PetSequenceStepStatus;
  at: number;
  reason?: PetPerformanceRejection;
  /** 仅 U2-1 已归一化的真实执行链提供；不包含 payload。 */
  intent?: PetSequenceStepIntentTrace;
  /** 仅存在本地 child activity 树时提供；skipped 也使用同一计划派生 ID。 */
  activityId?: string;
}

export interface PetSequenceDeps {
  execute(action: PetPerformanceAction, signal?: AbortSignal, index?: number): Promise<PetDirectiveOutcome>;
  /** 可选的本地 child activity 注册表；未提供时保持旧 sequence 行为。 */
  activityTree?: DirectiveActivityTree;
  setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
  /** 外部取消标记；在调度下一步前检查，避免 abort 与定时器回调竞态。 */
  isCancelled?: () => boolean;
  /** 只读步骤轨迹；不得携带台词正文或模型 payload。 */
  onStep?: (event: PetSequenceStepEvent) => void;
  /** 父结果可能先返回；等全部已启动步骤退出后再关闭调试轨迹。 */
  onTraceIdle?: () => void;
  cancelReason?: () => PetPerformanceRejection | undefined;
  now?: () => number;
  /** 为真实 runner 的步骤附加稳定子 Intent 关联；返回 null 时不伪造映射。 */
  intentForStep?: (index: number, action: PetPerformanceAction) => PetSequenceStepIntentTrace | null;
  /** 子步骤失败策略；缺省保持旧 fail-fast。 */
  failurePolicy?: PetSequenceFailurePolicy;
}

export interface PetSequenceHandle {
  done: Promise<PetDirectiveOutcome>;
  abort(reason: PetPerformanceRejection, detail: string): void;
}

/** 时间轴总长：显式 totalMs 与「末步 atMs + 动作估算」取大，避免显式值截断动作 */
export function sequenceTotalMs(sequence: PetSequenceDirective): number {
  const estimated = Math.max(
    0,
    ...sequence.items.map(
      (item) => item.atMs + estimatePerformanceActionMs(item.directive),
    ),
  );
  return Math.max(sequenceDirectiveDurationMs(sequence), estimated);
}
