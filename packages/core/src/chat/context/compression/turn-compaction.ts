/** 回合后压缩与降级（批次 20 从 turn-context.ts 外提，守 260 行预警） */
import { HISTORY_MESSAGE_SAFETY_CAP } from '@wbfm/shared/constants';
import type { Assistant, Conversation } from '@wbfm/shared/types';
import type { CondensationTrigger } from '@wbfm/shared/schemas';
import type { SessionLogService } from '../../../session-log/session-log-service';
import type { ChatMessage, ToolDefinition, TraceHandle } from '@wbfm/ai';
import type { AttachmentService } from '../../../services/assistant/attachment-service';
import type { ConversationService } from '../../../services/assistant/conversation-service';
import { estimateMessageTokens, estimateTokens, resolveReserveTokens } from '../context-budget';
import type { ResolvedChatTarget } from '../model-resolver';
import { resolveEffectiveContextWindow } from '../window/effective-window';
import { buildImageMap, toAiContent } from '../multimodal';
import { planCompaction, summarizeConversationStructured } from './summarizer';
import { clipCondensedPayload } from './condensed-payload';

export interface CompactionParams {
  conversations: ConversationService;
  attachments: Pick<AttachmentService, 'loadImages'>;
  conversation: Conversation;
  assistant: Assistant;
  target: ResolvedChatTarget;
  toolDefs: ToolDefinition[];
  /** 本轮真实 completion tokens（校准下轮输出预留） */
  lastCompletionTokens: number | null;
  signal?: AbortSignal;
  traceParent: TraceHandle | null;
  /** v4.8：事件日志（记录 context_condensed；缺省不落事件） */
  events?: SessionLogService;
  /** v4.8：压缩触发原因 */
  trigger?: CondensationTrigger;
  /** v4.8：用户显式压缩——跳过水位阈值 */
  force?: boolean;
}

export interface CompactionResult {
  /** 本次新折叠的消息条数；0 表示无需压缩 */
  compactedTurns: number;
  /** 本次写回的（递归合并后）摘要；未压缩为 null */
  summary: string | null;
}

/**
 * v0.5 回合后压缩：基于未折叠历史做压缩决策，触发时把最旧若干轮
 * 递归摘要后写回 conversations.summary/summary_turns，下一轮生效。
 * 任何失败由调用方吞掉并降级为纯截断，本函数不处理 UI 事件。
 */
export async function compactIfNeeded(params: CompactionParams): Promise<CompactionResult> {
  const { conversations, attachments, conversation, assistant, target, toolDefs } = params;
  const unfolded = conversations.recentMessagesAfter(
    conversation.id,
    conversation.summaryTurns,
    HISTORY_MESSAGE_SAFETY_CAP,
  );
  const imageMap = buildImageMap(attachments, unfolded);
  const mapped = unfolded.map(
    (message): ChatMessage => ({ role: message.role, content: toAiContent(message, imageMap) }),
  );

  const effectiveWindow = resolveEffectiveContextWindow(target.model).effective;
  const plan = planCompaction({
    history: mapped,
    contextWindow: effectiveWindow,
    personaTokens: estimateTokens(assistant.systemPrompt),
    toolsTokens: toolDefs.length ? estimateTokens(JSON.stringify(toolDefs)) : 0,
    reserveTokens: resolveReserveTokens(
      params.lastCompletionTokens,
      effectiveWindow,
    ),
    memoryEnabled: assistant.memoryEnabled,
    force: params.force,
  });
  if (!plan) return { compactedTurns: 0, summary: null };

  const folded = unfolded.slice(0, plan.foldCount);
  const structured = await summarizeConversationStructured({
    target,
    previousSummary: conversation.summary,
    folded,
    signal: params.signal,
    traceParent: params.traceParent,
  });
  const summary = structured.payload.summary;
  conversations.updateSummary(
    conversation.id,
    summary,
    conversation.summaryTurns + plan.foldCount,
  );
  // 结构化事实单独持久化：失败不影响摘要写回与主链路
  try {
    conversations.saveSummaryFacts(
      conversation.id,
      structured.payload,
      folded.map((message) => message.id),
    );
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(
      `[wbfm] 会话事实落库失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  // v4.8：压缩事件化——摘要投影仍写 conversations，事件作为可回溯真源
  const kept = mapped.slice(plan.foldCount);
  const afterTokens =
    kept.reduce((sum, message) => sum + estimateMessageTokens(message), 0) +
    estimateTokens(summary);
  params.events?.recordChat(
    conversation.id,
    'context_condensed',
    clipCondensedPayload({
      trigger: params.trigger ?? 'threshold',
      foldedMessageIds: folded.map((message) => message.id),
      summary,
      facts: structured.payload.facts.map((fact) => ({ key: fact.key, value: fact.value })),
      decisions: structured.payload.decisions,
      openLoops: structured.payload.openLoops,
      beforeTokens: plan.totalTokens,
      afterTokens,
      fidelityMissing: structured.fidelityMissing,
      degraded: false,
    }),
  );
  return { compactedTurns: plan.foldCount, summary };
}

/**
 * 回合成功后调用：尝试压缩，任何失败（摘要模型不可用/空结果/网络）都只记日志，
 * 降级为下轮继续 token 截断，绝不影响已完成的回答。
 */
export async function runPostTurnCompaction(
  params: CompactionParams,
): Promise<CompactionResult | null> {
  try {
    return await compactIfNeeded(params);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(
      `[wbfm] 对话压缩失败，降级为 token 截断：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    // v4.8：失败也留一条降级事件，便于回放「当时为什么没压成」
    if (!params.signal?.aborted) {
      params.events?.recordChat(params.conversation.id, 'context_condensed', {
        trigger: params.trigger ?? 'threshold',
        foldedMessageIds: [],
        summary: '',
        facts: [],
        decisions: [],
        openLoops: [],
        beforeTokens: 0,
        afterTokens: 0,
        fidelityMissing: [],
        degraded: true,
      });
    }
    return null;
  }
}
