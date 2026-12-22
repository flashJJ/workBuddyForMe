/** 桌面动作门控/指示/期望契约（从 desktop-action/types.ts 外提，守 260 行预警） */
import type {
  ActionPolicyDecision,
  ActionRequest,
  OperationBinding,
} from '@wbfm/shared/schemas';
import type { ActionApproval, ActionProviderIdentity } from '../../../tools/guard/action-context';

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
