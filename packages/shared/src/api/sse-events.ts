/** SSE 事件名、用量与编译进度载荷（批次 21 从 sse.ts 外提，守 260 行预警） */

/** SSE 事件类型（POST /api/chat/stream） */
export const SSE_EVENT = {
  META: 'meta',
  DELTA: 'delta',
  CITATIONS: 'citations',
  MEMORIES: 'memories',
  /** v5.3：工作区笔记片段召回 */
  WORKSPACE_MEMORIES: 'workspaceMemories',
  TOOL: 'tool',
  /** v0.6 M2：write/danger 工具执行前需用户授权（HITL） */
  TOOL_CONFIRMATION_REQUIRED: 'tool_confirmation_required',
  /** v4.16：本地 SearXNG 未运行，询问是否一键启动后继续搜索（决策回 POST /api/tools/confirm） */
  SEARCH_LOCAL_START_REQUIRED: 'search_local_start_required',
  /** v0.7 M3：任务 Agent 循环（运行/步骤时间线） */
  TASK: 'task',
  /** v0.8 Flow Studio：工作流运行/节点时间线 */
  FLOW: 'flow',
  /** v1.0 语音：按句合成的音频帧（audio=null 为仅展示片段，如表情标签） */
  VOICE_AUDIO: 'voice_audio',
  /** v1.0 语音：会话状态机变更（idle/listening/thinking/speaking） */
  VOICE_STATE: 'voice_state',
  /** v1.3 M4：知识编译进度（首帧快照 + 队列增量） */
  COMPILE: 'compile',
  /** v1.4：多智能体协作（角色/轮次切换、交接、裁决、预算、增量文本） */
  AGENT_PHASE: 'agent_phase',
  AGENT_HANDOFF: 'agent_handoff',
  AGENT_REVIEW: 'agent_review',
  AGENT_BUDGET: 'agent_budget',
  AGENT_DELTA: 'agent_delta',
  /** v1.4 M4：协作 Executor 调用 write/danger 工具前的人工授权请求（HITL；决策回 POST /api/tools/confirm） */
  AGENT_TOOL_CONFIRM: 'agent_tool_confirm',
  /** v4.7 P1：复杂任务的只读计划预览（等待用户批准/拒绝后继续） */
  AGENT_PLAN_PREVIEW: 'agent_plan_preview',
  /** v4.9：协作角色的上下文装配快照（预算/实际/是否截断） */
  CONTEXT_SCENE_SNAPSHOT: 'context_scene_snapshot',
  /** v1.9 M3：会议模式（本轮发言序列/流式台词/落库消息/状态机） */
  MEETING_TURN: 'meeting_turn',
  MEETING_DELTA: 'meeting_delta',
  MEETING_STORY_RECALL: 'meeting_story_recall',
  MEETING_MESSAGE: 'meeting_message',
  MEETING_STATUS: 'meeting_status',
  MEETING_TURN_STATE: 'meeting_turn_state',
  /** v2.7：工作信号快照（桌宠/审批页独立订阅） */
  WORK_SIGNAL: 'work_signal',
  /** v4.18：首字前自动切换备用模型（可见提示，不静默降级） */
  MODEL_SWITCHED: 'model_switched',
  /** v4.18：会话 token 预算达到 80% 提示 */
  BUDGET_WARNING: 'budget_warning',
  DONE: 'done',
  ERROR: 'error',
} as const;

export type SseEventName = (typeof SSE_EVENT)[keyof typeof SSE_EVENT];

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** v1.3 M4：编译进度（队列车道内存态，结构与 core CompileKbProgress 一致） */
export interface CompileProgressPayload {
  kbId: string;
  running: boolean;
  currentDocumentId: string | null;
  done: number;
  failed: number;
  total: number;
}

/**
 * v1.3 M4：compile 事件载荷（判别联合）——
 * 首帧快照：counts（DB 状态桶）+ progress（无运行时为 null）；
 * 队列增量：type='progress'|'idle' + progress。
 */
export type CompileSsePayload =
  | {
      counts: { queued: number; running: number; ready: number; failed: number; skipped: number };
      progress: CompileProgressPayload | null;
    }
  | { type: 'progress' | 'idle'; progress: CompileProgressPayload };
