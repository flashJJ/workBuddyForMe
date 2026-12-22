/**
 * v0.8 Flow Studio 可视化工作流契约（视图模型 + SSE 事件）。
 * 图结构的 zod 校验契约见 schemas/flow.ts。
 */

import type { SseEvent } from '../api/index';
import type { FlowTrigger } from './flow-model';

export * from './flow-reliability';
export * from './flow-model';

// ── SSE 运行事件（GET /api/flows/runs/[id]/events） ──

export const FLOW_EVENT_TYPES = [
  'run_started',
  'node_started',
  'node_succeeded',
  'node_skipped',
  'node_waiting_human',
  'node_agent_event',
  'node_failed',
  'run_succeeded',
  'run_failed',
  'run_cancelled',
] as const;
export type FlowEventType = (typeof FLOW_EVENT_TYPES)[number];

/**
 * v1.4：agent 节点内部协作事件（Planner/Executor/Reviewer 帧原样桥接）。
 * 复用 agent SSE 帧联合，包在 flow 的 node_agent_event 载荷内下发，
 * 时间线据此展开只读子泳道（M4 提供完整泳道组件）。
 */
export type AgentNodeInnerEvent = SseEvent<
  | 'agent_phase'
  | 'agent_handoff'
  | 'agent_review'
  | 'agent_budget'
  | 'agent_tool_confirm'
  | 'agent_plan_preview'
  | 'context_scene_snapshot'
  | 'done'
  | 'error'
>;

interface FlowRunEventBase {
  runId: string;
  workflowId: string;
}

/** SSE flow 事件载荷（判别联合；节点事件必带 nodeId） */
export type FlowEventPayload =
  | (FlowRunEventBase & {
      type: 'run_started';
      version: number;
      trigger: FlowTrigger;
      /** v4.22：本次运行实际生效的并行度（缺省 1；旧读取方忽略即可） */
      parallelism?: number;
      /** v4.23：是否从 checkpoint 续跑 */
      resumed?: boolean;
      /** v4.23：续跑原因（waiting_human / safe_in_flight / empty_checkpoint） */
      resumeReason?: string;
    })
  | (FlowRunEventBase & {
      type: 'node_started';
      nodeId: string;
      nodeType: string;
      /** 引用解析后的实际入参（试运行面板/落库用，M1 起携带） */
      inputs?: unknown;
      /** v4.23：尝试序号（1 起；首次可省略） */
      attempt?: number;
    })
  | (FlowRunEventBase & {
      type: 'node_succeeded';
      nodeId: string;
      /** 输出摘要/完整结果（试运行面板用；大对象由 API 层决定是否裁剪） */
      outputs?: unknown;
      durationMs?: number;
    })
  | (FlowRunEventBase & { type: 'node_skipped'; nodeId: string; reason: string })
  | (FlowRunEventBase & { type: 'node_waiting_human'; nodeId: string })
  | (FlowRunEventBase & {
      type: 'node_agent_event';
      nodeId: string;
      /** 协作运行 id（agent_runs.id） */
      agentRunId: string;
      /** 内部协作帧（phase/handoff/review/budget/done/error） */
      event: AgentNodeInnerEvent;
    })
  | (FlowRunEventBase & {
      type: 'node_failed';
      nodeId: string;
      message: string;
      /** v4.23：最终失败的尝试序号 */
      attempt?: number;
    })
  | (FlowRunEventBase & { type: 'run_succeeded'; output: unknown })
  | (FlowRunEventBase & { type: 'run_failed'; message: string; nodeId?: string })
  | (FlowRunEventBase & { type: 'run_cancelled' });
