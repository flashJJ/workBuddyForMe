import type {
  ActionPolicyDecision,
  ActionRequest,
  DesktopTrustedContext,
  NormalizedDesktopAction,
  OperationBinding,
} from '@wbfm/shared/schemas';
import type {
  AttemptGrantState,
  AttemptGrantStore,
  RouteTicket,
  TicketStore,
} from '../../services/action-tickets/index';
import type { ToolResult } from '../../tools/types';
import type { ToolEntryId } from '../../tools/guard/entry-matrix';
import type {
  ActionApproval,
  ActionContext,
  ActionProviderIdentity,
} from '../../tools/guard/action-context';
import type {
  DesktopRunStateProvider,
  DesktopTargetRevalidator,
} from '../../tools/guard/desktop-execution-authorizer';
import type {
  GuardedToolDispatchInput,
  GuardedToolErrorCode,
} from '../../tools/guard/guarded-tool-executor';
import type { TaskPerformanceFeedbackOrchestrator } from './performance-feedback/types';

/**
 * v7.10 Task 4：TaskLoop/chat/flow 共用的桌面动作执行链契约。
 * 约束：不持有 ticketId 明文；模型/flow/subagent 输入不能注入这里的字段。
 */

/** v7.10 Task 4：TaskLoop 服务端可信目标绑定（来自目标 registry/观察；模型不可提供） */
export interface TaskLoopDesktopTarget {
  targetId: string;
  generation: number;
  source?: string;
  origin?: string;
  providerIdentity?: ActionProviderIdentity;
}

/** v7.10 Task 4：步骤事件携带的桌面动作摘要（ActionRequest 不含 ticketId） */
export interface TaskStepActionMeta {
  actionRequest?: ActionRequest;
  targetSummary?: string;
}

/** 门控放行后交给执行链的服务端元数据（由 gateToolPermission 构造） */
export interface DesktopActionGateMeta {
  actionRequest: ActionRequest;
  actionPolicyDecision: ActionPolicyDecision;
  approvalBinding?: OperationBinding;
  /** 审批来源摘要：mode_allow / action_grant / hitl / gate_allow */
  actionApproval?: ActionApproval;
  targetSummary?: string;
  normalizedRoute?: string;
  normalizedArgs?: Readonly<Record<string, unknown>>;
}

/** 服务端注入的桌面动作运行时（生产未注入 dispatch 时真实写保持关闭） */
export interface DesktopActionRuntime {
  attemptGrants: AttemptGrantStore;
  ticketStore: Pick<TicketStore, 'issue' | 'get' | 'cancel' | 'markOutcomeUnknown'>;
  revalidateTarget?: DesktopTargetRevalidator;
  /** v7.10 P2-5：运行态/停止代际 provider 必需；缺失时执行链失败关闭，不再回退静态 scope.stopEpoch */
  getRunState: DesktopRunStateProvider;
  /** 受信分发回调；缺省时 GuardedToolExecutor 返回 desktop_write_unavailable，绝不调用裸工具 */
  dispatch?: (input: GuardedToolDispatchInput) => Promise<ToolResult> | ToolResult;
  indicator?: TaskActionIndicator;
  verifier?: DesktopActionVerifier;
  indicatorWindowMs?: number;
  recoveryWindowMs?: number;
  now?: () => number;
  resolveProviderIdentity?: (input: {
    targetId: string;
    generation: number;
  }) => ActionProviderIdentity | null;
  /** v7.71 U5-2：可选角色反馈编排器（只消费可信生命周期、发非写通道 Intent；不参与执行/授权判定） */
  performance?: TaskPerformanceFeedbackOrchestrator;
}

export interface TaskActionIndicatorInput {
  runId: string;
  callId: string;
  toolName: string;
  targetSummary: string;
  actionSummary: string;
  actionRequest: ActionRequest;
}

export interface TaskActionIndicatorCancelInput {
  callId: string;
  runId: string;
}

/** 动作前提示通道（复用既有 pet directive/attention/highlight；纯提示，不拦截点击、不替代 HITL） */
export interface TaskActionIndicator {
  show(input: TaskActionIndicatorInput): Promise<void> | void;
  cancel?(input: TaskActionIndicatorCancelInput): Promise<void> | void;
}

export interface TaskActionIndicatorOutcome {
  shown: boolean;
  cancelled: boolean;
  reason?: string;
  windowMs: number;
}

export type PostActionExpectation =
  | {
      kind: 'window';
      present?: boolean;
      /** 精确窗口句柄（十进制字符串）；与 titleContains/processId 可组合 */
      handle?: string;
      titleContains?: string;
      processId?: number;
      foreground?: boolean;
    }
  | {
      kind: 'process';
      present: boolean;
      processId?: number;
      nameContains?: string;
    }
  | {
      kind: 'web';
      urlContains?: string;
      /** 隐私保留 URL 校验：与通道返回的 URL 哈希精确匹配 */
      urlHash?: string;
      domainContains?: string;
      titleContains?: string;
      textContains?: string;
      /** 仅可见 DOM/ARIA 元素摘要文本（role/name/textSummary），不含表单输入值 */
      domContains?: string;
      inputValue?: string;
      errorHintAbsent?: boolean;
      errorHintContains?: string;
    }
  | {
      kind: 'input';
      value?: string;
      errorHintAbsent?: boolean;
      errorHintContains?: string;
    };

/** 执行后只读观察快照（由 read-only observe 端口产生；不含写权限） */
export interface PostActionObservation {
  kind: 'window' | 'process' | 'web' | 'input';
  observedAt: number;
  observationGeneration?: number;
  window?: {
    present?: boolean;
    handle?: string;
    title?: string;
    processId?: number;
    foreground?: boolean;
  };
  process?: { present?: boolean; processId?: number; name?: string };
  web?: {
    url?: string;
    urlHash?: string;
    domain?: string;
    title?: string;
    text?: string;
    domText?: string;
    inputValue?: string;
    errorHint?: string | null;
  };
  input?: {
    value?: string;
    errorHint?: string | null;
  };
}

export interface PostActionObservationResult {
  expectations: readonly PostActionExpectation[];
  observation: PostActionObservation | null;
}

export type DesktopActionVerificationStatus = 'matched' | 'mismatch' | 'timeout' | 'unknown';

export interface DesktopActionVerification {
  status: DesktopActionVerificationStatus;
  reasonCode: string;
  detail?: string;
  observationGeneration?: number;
  recoveryAttempted?: boolean;
  recoveredBy?: string;
}

export interface DesktopActionVerifierInput {
  actionRequest: ActionRequest;
  /** 单源规范化后的动作参数（服务端只读视图，不落库） */
  normalizedArgs: Readonly<Record<string, unknown>>;
  result: ToolResult;
  now: number;
  signal?: AbortSignal;
}

/** 执行后只读验证端口；实现方只允许只读 observe，不得重放写操作 */
export type DesktopActionVerifier = (
  input: DesktopActionVerifierInput,
) => Promise<DesktopActionVerification>;

export type DesktopActionOutcome =
  | 'succeeded'
  | 'failed'
  | 'outcome_unknown'
  | 'denied'
  | 'unavailable'
  | 'cancelled';

export interface DesktopActionExecutionRecord {
  actionRequest: ActionRequest;
  targetSummary: string;
  policyDecision: ActionPolicyDecision;
  approval: ActionApproval | null;
  attemptId: string;
  grantId: string;
  route: string;
  grantState: AttemptGrantState | null;
  guardErrorCode?: GuardedToolErrorCode | 'desktop_write_disabled_entry';
  dispatched: boolean;
  outcome: DesktopActionOutcome;
  result: ToolResult;
  normalizedArgsHash: string;
  observationGeneration: number;
  runGeneration: number;
  stopEpoch: number;
}

export interface DesktopActionDispatchCommitInput {
  normalized: NormalizedDesktopAction;
  ticket: RouteTicket;
  context: ActionContext;
}

export type DesktopActionBeforeDispatch = (
  input: DesktopActionDispatchCommitInput,
) =>
  | { ok: true }
  | { ok: false; reasonCode?: string }
  | Promise<{ ok: true } | { ok: false; reasonCode?: string }>;

export interface DesktopActionRunScope {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  source: string;
  providerIdentity?: ActionProviderIdentity;
  approval?: ActionApproval | null;
  trustedContext?: DesktopTrustedContext | null;
  isStopped?: () => boolean;
  /** v7.10 Task 4：fetch 前提交点持久化钩子（TaskLoop 写入 task_steps dispatched 信封；失败禁止 fetch） */
  beforeDispatch?: DesktopActionBeforeDispatch;
}

export interface DesktopActionLifecycleReport {
  entry: ToolEntryId;
  record: DesktopActionExecutionRecord;
  targetSummary: string;
  indicator: TaskActionIndicatorOutcome;
  verification: DesktopActionVerification | null;
  recoveryConsumed: boolean;
  result: ToolResult;
}

/** dispatch 侧明确无法确认结果时抛出（可能已产生副作用，不得自动重试） */
export class DesktopActionOutcomeUnknownError extends Error {
  constructor(message = '桌面写操作结果未知') {
    super(message);
    this.name = 'DesktopActionOutcomeUnknownError';
  }
}

/**
 * v7.10 Task 4：容器级运行时注册表（单进程单实例，经 globalThis 跨 route chunk 共享）。
 * web 容器装配完成后注册唯一 runtime，TaskLoop/chat/flow 未显式注入 params 时读取同一实例；
 * 测试/关闭时显式置 null，避免跨用例串用授权链。
 */
const HOST_RUNTIME_GLOBAL_KEY = '__WBFM_DESKTOP_ACTION_RUNTIME__' as const;
type HostRuntimeHolder = { [HOST_RUNTIME_GLOBAL_KEY]?: DesktopActionRuntime | null };

export function setDesktopActionRuntime(runtime: DesktopActionRuntime | null): void {
  (globalThis as HostRuntimeHolder)[HOST_RUNTIME_GLOBAL_KEY] = runtime;
}

export function getDesktopActionRuntime(): DesktopActionRuntime | null {
  return (globalThis as HostRuntimeHolder)[HOST_RUNTIME_GLOBAL_KEY] ?? null;
}
