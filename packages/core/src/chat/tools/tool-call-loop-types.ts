import type { ChatMessage, ToolCall, TraceHandle } from '@wbfm/ai';
import type { Citation, ToolTraceEntry } from '@wbfm/shared/types';
import type { ResearchDepth } from '@wbfm/shared/constants';
import type { ServiceDeps } from '../../services/base/deps';
import type { ToolContext, ToolMap } from '../../tools/types';
import type { ToolRuntime } from '../../tools/tool-runtime';
import type { SessionCapabilityView } from '../../tools/capability-view';
import type { ActionProviderIdentity } from '../../tools/guard/action-context';
import type { DesktopActionRuntime } from '../../agent/desktop-action/types';
import type { ApprovalContext } from './tool-permission-gate';

/** v7.10 Task 4：聊天入口的服务端桌面运行作用域（模型不可注入） */
export interface ChatDesktopRunScope {
  runGeneration?: number;
  stopEpoch?: number;
  target?: { targetId: string; generation: number; source?: string } | null;
  origin?: string;
  providerIdentity?: ActionProviderIdentity;
}

export interface ToolCallLoopParams {
  calls: ToolCall[];
  toolMap: ToolMap;
  toolCtx: ToolContext;
  deps: ServiceDeps;
  /** v0.6 M4：工具运行时（用于 resolveTool 获取 source） */
  runtime: ToolRuntime;
  assistantId: string;
  /** v0.7 M2：任务作用域（对话 id / 任务运行 id），用于 remember='task' 批量授权 */
  taskScope?: string;
  /** v2.7：审批中心深链与运行归属 */
  approvalContext?: ApprovalContext;
  turnTrace: TraceHandle | null;
  /** v7.36-22：本轮能力视图（发现与执行同源；缺省回退 toolMap 判空） */
  capabilityView?: SessionCapabilityView;
  /** 工具调用追踪（本函数会 push 条目） */
  trace: ToolTraceEntry[];
  /** 出站消息（本函数会 push tool 结果消息） */
  outgoing: ChatMessage[];
  citations: Citation[];
  signal?: AbortSignal;
  /** v1.1：每条工具消息的入模 token 预算（context-budget 装配时下发） */
  toolMessageBudgetTokens: number;
  /** v4.11：本轮生效窗口与检索深度（决定工具结果 token 预算与页数上限） */
  contextWindow?: number;
  researchDepth?: ResearchDepth;
  /**
   * v2.27：本轮 fetch_webpage 各 URL 的连续失败计数（跨工具轮共享，由编排器创建）。
   * 缺省时仅在本次循环内计数。
   */
  fetchFailures?: Map<string, number>;
  /** 中断收尾：stopMessage + saveMessageToolTrace（由编排器注入） */
  onAbort: () => void;
  /** v7.10 Task 4：桌面动作运行时（缺省取 deps.desktopActions；缺 dispatch 时真实写仍关闭） */
  desktopActions?: DesktopActionRuntime | null;
  /** v7.10 Task 4：服务端可信运行作用域（目标/代际/Provider 身份） */
  desktopRun?: ChatDesktopRunScope;
}

export interface ToolCallLoopOutcome {
  /** true=处理中断，调用方应 yield done 并 return */
  aborted: boolean;
  citations: Citation[];
  /** v2.27：本轮进入降级的抓取 URL（编排器据此提示「基于搜索摘要作答」） */
  degradedFetchUrls: string[];
}
