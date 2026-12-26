import type { ChatMessage } from '@wbfm/ai';
import type { PermissionLevel, ToolTraceEntry } from '@wbfm/shared/types';
import type {
  ActionPolicyDecision,
  ActionRequest,
  AgentPermissionMode,
  AgentPolicy,
  OperationBinding,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../services/base/deps';
import type { Tool } from '../../tools/types';
import type { ActionApproval } from '../../tools/guard/action-context';

/** v2.13 M3：门控类型外迁（守住 300 行门禁；对外仍从 tool-permission-gate 再导出） */

export interface ApprovalContext {
  runId?: string | null;
  conversationId?: string | null;
  deepLink: string;
}

/** v2.30：能力安装审批详情（只读目录快照，供确认框展示） */
export interface ToolConfirmationDetails {
  catalogId: string;
  name: string;
  kind: string;
  version: string;
  source: string;
  installStrategy: string;
  signatureStatus?: string;
  permissions: string[];
  effects: string[];
  toolNames: string[];
}

export interface ToolGateParams {
  deps: ServiceDeps;
  tool: Tool | undefined;
  toolName: string;
  callId: string;
  argsSummary: string;
  assistantId: string;
  signal?: AbortSignal;
  /** v0.6 M4：工具来源标识 */
  source: string;
  /** v0.6 M4：权限级别（调用方已解析，避免重复查 tool?.permission） */
  permission: PermissionLevel;
  /** v0.7 M2：任务作用域（对话 id / 任务运行 id），用于 remember='task' 批量授权 */
  taskScope?: string;
  /** v2.7：审批中心深链与运行归属 */
  approvalContext?: ApprovalContext;
  /** v2.13：原始参数（审批绑定需要；缺省时按空对象） */
  args?: unknown;
  /** v2.13：本次运行模式（缺省取策略 defaultMode） */
  mode?: AgentPermissionMode;
  /** v2.13：工作目录（realpath 归一化后） */
  workspacePath?: string | null;
  /** v2.13：调用方已解析的策略（缺省读 deps.agentPolicy） */
  policy?: AgentPolicy;
  /** v2.30：能力安装审批详情（仅 capability_install 填充） */
  details?: ToolConfirmationDetails;
  /** v7.10 Task 2：显式执行后端标识（缺省取 source：'builtin' | 'mcp:<server>'） */
  server?: string;
  /** v7.10 Task 2：受信任的 runId（浏览器工具 trustedContext 所需；由服务端注入） */
  runId?: string | null;
  /** v7.10 Task 2：受信任目标绑定（来自目标 registry/观察；模型不可提供） */
  target?: { targetId: string; generation: number; source?: string } | null;
  /** v7.10 Task 2：受信任 Origin（服务端观察结果） */
  origin?: string;
  /** v7.10 Task 2：run 代际与停止代际（ActionBinding 授权匹配用） */
  runGeneration?: number;
  stopEpoch?: number;
  /** v7.10 Task 2：可注入时钟（毫秒），默认 Date.now */
  now?: () => number;
  /** v7.36-22：会话能力视图允许工具集；提供时集合外调用在策略/审批前被拒绝（零副作用、不触发 HITL） */
  capabilityAllowedTools?: readonly string[];
}

export interface ToolGateResult {
  denied: boolean;
  /** denied=true 时已生成的拒绝 trace 条目（调用方负责 push） */
  traceEntry?: ToolTraceEntry;
  /** denied=true 时回灌给模型的「用户拒绝」tool 消息（调用方负责 push 到出站消息） */
  toolMessage?: ChatMessage;
  /** v7.10 Task 2：桌面写动作的授权请求/策略结论（执行链 Task 4 消费；含 normalized hash，不含 ticketId） */
  actionRequest?: ActionRequest;
  actionPolicyDecision?: ActionPolicyDecision;
  approvalBinding?: OperationBinding;
  /** v7.10 Task 4：服务端审批来源摘要（mode_allow/action_grant/hitl）与规范化结果/target 摘要（不落 ticketId） */
  actionApproval?: ActionApproval;
  actionNormalized?: { route: string; normalized: Readonly<Record<string, unknown>> };
  actionTargetSummary?: string;
}
