/** 工具调用步骤共享类型（从 tool-call-step.ts 外提，守 260 行预警） */
import type { ChatMessage, ToolCall, TraceHandle } from '@wbfm/ai';
import type { PermissionLevel, ToolTraceEntry } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../../services/base/deps';
import type { DesktopActionGateMeta, DesktopActionRuntime } from '../../../agent/desktop-action/types';
import type { ChatDesktopRunScope } from '../tool-call-loop-types';
import type { Tool, ToolContext, ToolMap, ToolResult } from '../../../tools/types';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { SessionCapabilityView } from '../../../tools/capability-view';
import type { ToolTurnBudget } from '../../../tools/budget/turn-budget';
import type { ApprovalContext } from '../tool-permission-gate';

/** 单次工具调用的共享上下文（调用循环与并行批处理共用） */
export interface ToolStepContext {
  toolCtx: ToolContext;
  toolMap: ToolMap;
  deps: ServiceDeps;
  runtime: ToolRuntime;
  assistantId: string;
  /** v7.36-22：本轮能力视图（发现与执行同源；缺省回退 toolMap 判空） */
  capabilityView?: SessionCapabilityView;
  taskScope?: string;
  approvalContext?: ApprovalContext;
  turnTrace: TraceHandle | null;
  trace: ToolTraceEntry[];
  outgoing: ChatMessage[];
  signal?: AbortSignal;
  toolMessageBudgetTokens: number;
  fetchFailures: Map<string, number>;
  degradedFetchUrls: string[];
  budget: ToolTurnBudget;
  /** v4.16：本轮是否已提示并启动过本地搜索（多个并发搜索只弹一次） */
  localSearchStarted: boolean;
  /** v7.10 Task 4：服务端桌面动作运行时与运行作用域 */
  desktopActions?: DesktopActionRuntime | null;
  desktopRun?: ChatDesktopRunScope;
}

/** 已通过门控、可以执行的调用（immediate 存在时无需真正执行） */
export interface ReadyToolCall {
  kind: 'ready';
  call: ToolCall;
  args: unknown;
  tool: Tool | null;
  source: string;
  permission: PermissionLevel;
  argsSummary: string;
  startedAt: number;
  immediate?: ToolResult;
  /** 预算拒绝的结果不计入用量 */
  countBudget: boolean;
  fetchUrl: string | null;
  skippedByDegrade: boolean;
  /** v7.10 Task 4：门控放行后的桌面动作授权元数据（仅桌面工具、无 ticketId） */
  desktopGate?: DesktopActionGateMeta;
}

export type PreparedToolCall =
  | ReadyToolCall
  | { kind: 'skip' }
  | { kind: 'abort' };
