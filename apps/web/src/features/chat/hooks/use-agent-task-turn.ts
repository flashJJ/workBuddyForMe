'use client';

import * as React from 'react';
import type { Message } from '@wbfm/shared/types';
import type { AgentRunView } from '@wbfm/shared/schemas';
import { useConversationMutations } from '@/lib/hooks/chat';
import { API } from '@/lib/api/endpoints';
import { apiGet, apiPost } from '@/lib/api/client';
import {
  initAgentCard,
  mergeRunView,
  reduceAgentFrame,
  useAgentRunStream,
  type AgentCardEntry,
  type AgentCardState,
  type AgentRunDetail,
} from '@/features/agent-collab';
import { uiTaskEventBus } from '@/features/events/bus';
import { runGraphLiveBus } from '@/features/run-graph';
import type { PendingToolConfirmation } from '../types/chat-session.types';

/**
 * v1.4 任务模式单轮协作（从 use-chat-session 外迁控行数）：
 * 建会话（如需）→ POST /api/agent/runs → 订阅协作 SSE → 终态权威对账，
 * 泳道卡按助手消息 id 挂在 live 消息流上（live only）。
 */
export interface AgentTaskTurnParams {
  assistantId: string;
  conversationId: string | null;
  /** v7.40：新会话归属项目（仅建会话时写入） */
  projectId?: string | null;
  onConversationCreated: (id: string) => void;
  /**
   * 推入用户消息+占位助手消息，返回助手消息 id。
   * regenerate=true：去掉尾部旧助手消息后挂新占位（不重复追加用户消息），
   * 用于任务模式失败后的「重新生成」。
   */
  pushTurn: (content: string, regenerate?: boolean) => string;
  patchAssistant: (patch: Partial<Message>) => void;
  /** 协作 Executor 工具门控帧（HITL 弹窗由会话页统一渲染） */
  onGateConfirm: (pending: PendingToolConfirmation) => void;
  /** 终态落账后刷新会话/消息查询 */
  onSettled: () => void;
}

const TERMINAL_STATUS: Message['status'] = 'completed';

const TERMINAL_RUN_STATUSES = new Set(['done', 'failed', 'cancelled', 'budget_exceeded']);
const GRAPH_FRAME_TYPES = new Set(['agent_phase', 'agent_handoff', 'agent_review', 'done', 'error']);

/** 终态权威对账：急停可能早于 SSE 建连，服务端收敛有短暂延迟，轮询至终态（上限 10s） */
async function fetchTerminalDetail(
  runId: string,
  isCurrent: () => boolean = () => true,
): Promise<AgentRunDetail> {
  const deadline = Date.now() + 10_000;
  let detail = await apiGet<AgentRunDetail>(API.agentRun(runId));
  while (isCurrent() && !TERMINAL_RUN_STATUSES.has(detail.run.status) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    detail = await apiGet<AgentRunDetail>(API.agentRun(runId));
  }
  return detail;
}

export function useAgentTaskTurn(params: AgentTaskTurnParams) {
  const conversationMutations = useConversationMutations();
  const agentStream = useAgentRunStream();
  const [agentCards, setAgentCards] = React.useState<Record<string, AgentCardEntry>>({});
  const [streaming, setStreaming] = React.useState(false);
  const generationRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  const patchCard = React.useCallback(
    (messageId: string, fn: (state: AgentCardState) => AgentCardState) => {
      setAgentCards((prev) => {
        const entry = prev[messageId];
        return entry ? { ...prev, [messageId]: { ...entry, state: fn(entry.state) } } : prev;
      });
    },
    [],
  );

  const start = React.useCallback(
    async (content: string, options?: { regenerate?: boolean }) => {
      const generation = ++generationRef.current;
      const isCurrent = () => mountedRef.current && generationRef.current === generation;
      const messageId = params.pushTurn(content, options?.regenerate ?? false);
      try {
        let convId = params.conversationId;
        if (!convId) {
          const conv = await conversationMutations.create.mutateAsync({
            assistantId: params.assistantId,
            ...(params.projectId ? { projectId: params.projectId } : {}),
          });
          if (!isCurrent()) return;
          convId = conv.id;
          params.onConversationCreated(conv.id);
        }
        const run = await apiPost<AgentRunView>(API.agentRuns, {
          assistantId: params.assistantId,
          conversationId: convId,
          goal: content,
        });
        if (!isCurrent()) {
          // POST 不能撤销；reset 后才创建成功的 run 需尽力收敛，避免留下孤儿任务。
          void apiPost(API.agentRunCancel(run.id), {}).catch(() => {
            /* 尽力取消孤儿 run 失败不影响本地 reset 状态 */
          });
          return;
        }
        setAgentCards((prev) => ({
          ...prev,
          [messageId]: { runId: run.id, state: initAgentCard(run.budget) },
        }));
        const publishGraph = (type: string, payload: unknown) =>
          runGraphLiveBus.publish({
            rootKind: 'conversation',
            rootId: convId,
            scope: 'agent',
            scopeId: run.id,
            type,
            payload,
          });
        publishGraph('run_started', { runId: run.id });
        await agentStream.start(run.id, {
          onStreamingChange: (value) => { if (isCurrent()) setStreaming(value); },
          onFrame: (frame) => {
            if (!isCurrent()) return;
            if (GRAPH_FRAME_TYPES.has(frame.event)) publishGraph(frame.event, frame.data);
            if (frame.event === 'agent_tool_confirm') {
              params.onGateConfirm({
                callId: frame.data.callId,
                tool: frame.data.tool,
                permission: frame.data.permission,
                argsSummary: frame.data.argsSummary,
                taskScope: frame.data.taskScope,
              });
            }
            patchCard(messageId, (state) => reduceAgentFrame(state, frame));
          },
        });
        if (!isCurrent()) return;
        // 终态权威对账（SSE done 不含终态枚举；status/outcome/error 以 GET 为准）
        const detail = await fetchTerminalDetail(run.id, isCurrent);
        if (!isCurrent()) return;
        patchCard(messageId, (state) => mergeRunView(state, detail.run));
        const outcome = detail.run.finalOutcome;
        const finalStatus: Message['status'] =
          detail.run.status === 'done' || detail.run.status === 'budget_exceeded'
            ? TERMINAL_STATUS
            : detail.run.status === 'cancelled'
              ? 'stopped'
              : 'error';
        params.patchAssistant({
          status: finalStatus,
          content: outcome?.summary ?? '',
          citations: outcome?.evidence ?? [],
          ...(detail.run.errorMessage
            ? { errorCode: detail.run.errorCode, errorMessage: detail.run.errorMessage }
            : {}),
        });
        // v1.7 任务族事件：仅 UI 会话总线（api/mcp/远端终态不经过），cancelled 不庆祝也不打气
        if (detail.run.status === 'done') {
          uiTaskEventBus.emit('success');
        } else if (detail.run.status === 'failed' || detail.run.status === 'budget_exceeded') {
          uiTaskEventBus.emit('failure');
        }
        params.onSettled();
      } catch (error) {
        if (!isCurrent()) return;
        params.patchAssistant({
          status: 'error',
          errorCode: 'AGENT_START_FAILED',
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [params, conversationMutations, agentStream, patchCard],
  );

  const stop = React.useCallback(() => agentStream.stop(), [agentStream]);

  /** 授权决策提交成功后清掉卡片内的待授权标记 */
  const clearGate = React.useCallback((callId: string) => {
    setAgentCards((prev) => {
      let changed = false;
      const next: Record<string, AgentCardEntry> = {};
      for (const [id, entry] of Object.entries(prev)) {
        if (entry.state.pendingConfirm?.callId === callId) {
          changed = true;
          next[id] = { ...entry, state: { ...entry.state, pendingConfirm: null } };
        } else {
          next[id] = entry;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const reset = React.useCallback(() => {
    generationRef.current += 1;
    agentStream.stop();
    setStreaming(false);
    setAgentCards({});
  }, [agentStream]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  return { agentCards, streaming, start, stop, clearGate, reset };
}
