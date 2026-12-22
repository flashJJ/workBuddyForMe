/**
 * v7.10 Task 0（V710-R0-1 / TR-0.1）：工具执行入口矩阵。
 *
 * 目标：每个执行入口要么经唯一 GuardedToolExecutor（executeEntryToolCall），
 * 要么在入口层显式 disabled，不存在未登记旁路。
 * - guarded：桌面写工具进入 GuardedToolExecutor；无可信 ActionContext 一律
 *   action_context_required，未注入在线 redeem/dispatch 链时仍 desktop_write_unavailable；
 * - disabled：入口层直接拒绝桌面写工具（desktop_write_disabled_entry），不进入底层工具。
 * 本矩阵只描述结构与接线事实；Task 4 已接入在线 redeem 与真实写 dispatch（受审批/票据/复核约束）。
 */

export const TOOL_ENTRY_IDS = [
  'task_loop',
  'task_loop_observe',
  'chat',
  'flow',
  'mcp',
  'debug_executor',
  'legacy_direct',
  'subagent',
  'meeting',
  'desktop_http',
  'pet_ipc',
] as const;

export type ToolEntryId = (typeof TOOL_ENTRY_IDS)[number];

/** 桌面写工具在入口处的策略 */
export type DesktopWriteEntryMode = 'guarded' | 'disabled';

export interface ToolEntryDescriptor {
  readonly id: ToolEntryId;
  readonly label: string;
  /** 实际调用点（静态核查路径） */
  readonly entrypoint: string;
  readonly desktopWrite: DesktopWriteEntryMode;
  /** core executeEntryToolCall/executeEntryCall 是否直接以该入口 id 接线 */
  readonly wiredExecutorCall: boolean;
  readonly note: string;
}

export const TOOL_ENTRY_MATRIX: Readonly<Record<ToolEntryId, ToolEntryDescriptor>> = Object.freeze({
  task_loop: {
    id: 'task_loop',
    label: 'TaskLoop 动作',
    entrypoint: 'packages/core/src/agent/task-loop.ts',
    desktopWrite: 'guarded',
    wiredExecutorCall: true,
    note: '动作调用经 executeEntryToolCall(task_loop, ...) 进入唯一 GuardedToolExecutor；无 ActionContext 默认拒绝',
  },
  task_loop_observe: {
    id: 'task_loop_observe',
    label: 'TaskLoop 观察',
    entrypoint: 'packages/core/src/agent/loop/task-loop-observe.ts#runObservation',
    desktopWrite: 'guarded',
    wiredExecutorCall: true,
    note: '观察工具经 executeEntryToolCall(task_loop_observe, ...)；只读工具透传，误配写工具同样被 Guarded 拒绝',
  },
  chat: {
    id: 'chat',
    label: '普通聊天 prepareToolCall 后执行',
    entrypoint: 'packages/core/src/chat/tools/tool-call-loop.ts + loop/local-search-start.ts',
    desktopWrite: 'guarded',
    wiredExecutorCall: true,
    note: '门控后的实际执行与本地搜索重试均经 executeEntryCall(chat, ...)，不因已有 gate 跳过最终拦截',
  },
  flow: {
    id: 'flow',
    label: 'flow tool 节点 / agent',
    entrypoint: 'packages/core/src/flow/run/flow-execution.ts + flow/handlers/tool.ts',
    desktopWrite: 'guarded',
    wiredExecutorCall: true,
    note: 'flow 节点经 ctx.executeTool/executeDesktopTool → executeEntryToolCall(flow, ...)；桌面写仅交互式确认且不豁免执行链/无人值守默认拒绝',
  },
  mcp: {
    id: 'mcp',
    label: '外部 MCP 工具（Tool 包装）',
    entrypoint: 'packages/core/src/mcp/mcp-tool.ts',
    desktopWrite: 'guarded',
    wiredExecutorCall: false,
    note: '外部 MCP 工具以 Tool 形式只经 chat/task_loop/flow 入口的 GuardedToolExecutor 执行；MCP annotations 不构成权限',
  },
  debug_executor: {
    id: 'debug_executor',
    label: '调试台执行器',
    entrypoint: 'packages/core/src/tools/debug-executor.ts',
    desktopWrite: 'disabled',
    wiredExecutorCall: true,
    note: '调试台不经 HITL；桌面写工具入口层直接 desktop_write_disabled_entry，只读调试保留',
  },
  legacy_direct: {
    id: 'legacy_direct',
    label: 'executeToolCall/executeCall 直接调用',
    entrypoint: 'packages/core/src/tools/tool-executor.ts',
    desktopWrite: 'disabled',
    wiredExecutorCall: true,
    note: '保留给只读测试/内部底层调用；直接调用桌面写工具一律拒绝，不构成写入口',
  },
  subagent: {
    id: 'subagent',
    label: '外部 CLI 子代理',
    entrypoint: 'packages/core/src/agents/subagent/subagent-run-service.ts',
    desktopWrite: 'disabled',
    wiredExecutorCall: false,
    note: '子代理为外部 CLI 进程，不挂载 core 桌面工具；父 run/grant 不能派生桌面写能力',
  },
  meeting: {
    id: 'meeting',
    label: '会议发言工具',
    entrypoint: 'packages/core/src/meeting/turn/speaker-tools.ts',
    desktopWrite: 'disabled',
    wiredExecutorCall: false,
    note: '会议工具白名单仅 story_recall/knowledge_search（只读），不能调用桌面写工具',
  },
  desktop_http: {
    id: 'desktop_http',
    label: 'desktop 控制通道路由',
    entrypoint: 'apps/desktop/src/main/computer/control-channel.ts + control/write-guard.ts',
    desktopWrite: 'disabled',
    wiredExecutorCall: false,
    note: '11 写路由无有效票据/在线 redeem 时 403 write_channel_disabled（pre_execution），不解析 body、不调用 handler/input；Task 4 已接入有效票据在线 redeem 后的真实 dispatch',
  },
  pet_ipc: {
    id: 'pet_ipc',
    label: 'pet 端点 / IPC / preload',
    entrypoint: 'apps/desktop/src/main/pet + preload',
    desktopWrite: 'disabled',
    wiredExecutorCall: false,
    note: 'pet 端点与窗口 IPC 只接受 schema 化表演/窗口指令，不转发 computer input 或写 handler，不派生桌面写权限',
  },
});

/** 是否为已登记入口 id */
export function isToolEntryId(value: unknown): value is ToolEntryId {
  return typeof value === 'string' && (TOOL_ENTRY_IDS as readonly string[]).includes(value);
}

/** 读取入口描述；未登记入口按编程错误 fail-closed（返回 null 由调用方拒绝） */
export function getToolEntryDescriptor(entry: ToolEntryId): ToolEntryDescriptor {
  const descriptor = TOOL_ENTRY_MATRIX[entry];
  if (!descriptor) {
    throw new Error(`未登记的工具执行入口：${String(entry)}`);
  }
  return descriptor;
}
