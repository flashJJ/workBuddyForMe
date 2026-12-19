/**
 * v7.10 Task 1：桌面动作契约类型与常量（纯类型，无副作用，不引入 node 模块）。
 * 约束：ActionRequest/DesktopAction 不含 ticketId 或任何受信任注入字段明文；
 * 工具名授权 ≠ 参数授权 ≠ 目标仍有效 ≠ 执行成功。
 */

export const ACTION_RISKS = ['low', 'medium', 'high', 'critical'] as const;
export type ActionRisk = (typeof ACTION_RISKS)[number];

export const ACTION_POLICY_OUTCOMES = ['allow', 'ask', 'deny'] as const;
export type ActionPolicyOutcome = (typeof ACTION_POLICY_OUTCOMES)[number];

export const ACTION_POLICY_LAYERS = [
  'policy',
  'mode',
  'risk',
  'path',
  'origin',
  'default',
] as const;
export type ActionPolicyLayer = (typeof ACTION_POLICY_LAYERS)[number];

export const DESKTOP_ACTION_POLICY_VERSION = 'v7.10-policy-1' as const;

/** 目标绑定：targetId 只是观察句柄，generation 用于判断旧观察是否失效。 */
export interface TargetBinding {
  targetId: string;
  generation: number;
  /** 目标来源：uia / window / browser / file 等 */
  source: string;
  windowHandle?: string;
  processName?: string;
  elementRef?: string;
  runId?: string;
  origin?: string;
}

/** 规范化后的桌面动作摘要（不含 ticketId；路径为策略归一后的绝对路径）。 */
export interface DesktopAction {
  server: string;
  toolName: string;
  /** 动作身份：内置工具为工具名，复合工具为 `Tool:mode`（如 FileSystem:read） */
  actionId: string;
  /** 复合工具 mode；内置工具固定为 'default' */
  mode: string;
  risk: ActionRisk;
  path?: string;
  paths?: readonly string[];
  origin?: string;
  argsHash: string;
  argsSummary?: string;
}

/** 动作请求（FR-1）：runId/callId/targetId/generation/action/mode/path/Origin/TTL。 */
export interface ActionRequest {
  runId: string;
  taskScope?: string;
  callId: string;
  target: TargetBinding;
  action: DesktopAction;
  requestedAt: string;
  expiresAt: string;
  policyVersion?: string;
  policyHash?: string;
}

/** 策略判定绑定摘要：路径、Origin、mode、target 或输入摘要变化都会改变它。 */
export interface ActionPolicyBinding {
  server: string;
  toolName: string;
  actionId: string;
  mode: string;
  risk: ActionRisk;
  path?: string;
  paths?: readonly string[];
  origin?: string;
  targetId?: string;
  targetGeneration?: number;
  argsHash: string;
  policyVersion: string;
  /** 现有 Agent 策略指纹（tools/paths/domains 等变化会改变绑定与 policyHash） */
  policyFingerprint: string;
}

/**
 * 策略判定结论。
 * full_access 下桌面写工具的 allow 仅表示跳过 HITL（skipsHitl=true）；
 * requiresExecutionChain 恒为 true：仍必须经 AttemptGrant/RouteTicket/在线 redeem/目标与代际复核。
 */
export interface ActionPolicyDecision {
  decision: ActionPolicyOutcome;
  risk: ActionRisk;
  reasonCode: string;
  layer: ActionPolicyLayer;
  matchedRule?: string;
  policyVersion: string;
  policyHash: string;
  binding: ActionPolicyBinding;
  requiresExecutionChain: boolean;
  skipsHitl: boolean;
}

export function isActionRisk(value: unknown): value is ActionRisk {
  return typeof value === 'string' && (ACTION_RISKS as readonly string[]).includes(value);
}
