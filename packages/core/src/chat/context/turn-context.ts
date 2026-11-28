import { DEFAULT_CONTEXT_TOKEN_BUDGET, HISTORY_MESSAGE_SAFETY_CAP, CONTEXT_MESSAGES_MIN, CONTEXT_MESSAGES_MAX, DEFAULT_CONTEXT_MESSAGES } from '@wbfm/shared/constants';
import { type Assistant, type Conversation, type Message } from '@wbfm/shared/types';
import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import type { ContextPlan, CondensationTrigger } from '@wbfm/shared/schemas';
import type { SessionLogService } from '../../session-log/session-log-service';
import {
  traceAsync,
  type ChatMessage,
  type ToolDefinition,
  type TraceHandle,
} from '@wbfm/ai';
import type { RagContext } from '../base/types';
import type { AttachmentService, ResolvedImage } from '../../services/assistant/attachment-service';
import type { ConversationService } from '../../services/assistant/conversation-service';
import { buildChatMessages } from './prompt';
import { buildIntentHintBlock } from './context-plan';
import {
  estimateMessageTokens,
  estimateTokens,
  resolveReserveTokens,
  type HistoryBudgetStats,
} from './context-budget';
import type { ResolvedChatTarget } from './model-resolver';
import { resolveEffectiveContextWindow } from './window/effective-window';
import { buildImageMap } from './multimodal';
import { toAiContent } from './multimodal';
import { planCompaction, summarizeConversationStructured } from './compression/summarizer';
import { clipCondensedPayload } from './compression/condensed-payload';

export interface TurnMessageParams {
  assistant: Assistant;
  /** 时间正序历史（含本轮用户消息；已折叠消息已由调用方排除） */
  history: Message[];
  rag: RagContext | null;
  images: Map<string, ResolvedImage>;
  /** 模型上下文长度（models.context_window）；null 时用兜底预算 */
  contextWindow: number | null;
  toolDefs: ToolDefinition[];
  lastCompletionTokens: number | null;
  /** 已持久化的对话递归摘要（注入 system 区块） */
  summary: string | null;
  /** 回合前召回的长期记忆（注入 system 区块） */
  memoryBlock: string | null;
  /** v2.26 P1：硬约束块（置顶 constraint 记忆） */
  constraintBlock?: string | null;
  /** v5.4：已验证规则块（confirmed rule） */
  rulesBlock?: string | null;
  /** v5.3：工作区 dashboard + 目录 */
  workspaceBlock?: string | null;
  /** v5.3：工作区召回片段 */
  workspaceSnippetsBlock?: string | null;
  /** v2.26 P1：会话结构化事实块 */
  factsBlock?: string | null;
  /** v0.6 M3：启用技能的提示词模板块（注入 system 区块） */
  skillBlock: string | null;
  /** v1.6：情绪状态段 + 尾块协议（仅情绪功能开启时传入） */
  emotionBlock: string | null;
  /** v1.8：助手当前选用角色卡（已解析；null=默认卡回落 systemPrompt） */
  card: ParsedCharacterCard | null;
  /** v1.8 M3：全局追加提示词（开关开且非空才传；固定在身份卡之后、情绪段之前） */
  globalAppendPrompt?: string | null;
  /** v5.8：她的自我块（全局追加之后、意图倾向之前） */
  selfBlock?: string | null;
  /** v5.12：操作者近况块（她的自我之后、意图倾向之前） */
  operatorBlock?: string | null;
  /** v5.12：跨会话相关片段（近况之后） */
  operatorSearchBlock?: string | null;
  /** v4.11：高置信意图的行为倾向（只加引导，不删工具/检索） */
  intentHintBlock?: string | null;
  /** v2.0：关系等级已解锁的用户称呼（未解锁不传） */
  cardNickname?: string | null;
  /** v4.8：意图上下文配额 */
  plan?: ContextPlan | null;
}

/**
 * v1.8 M3：上下文条数钳制（服务端为准）。
 * 取最近 N 条历史（N 越界/非整数时回落默认 20）；条数裁剪先于 token 预算裁剪。
 */
export function applyContextMessageCap<T>(messages: readonly T[], count: number | undefined | null): T[] {
  const n =
    typeof count === 'number' &&
    Number.isInteger(count) &&
    count >= CONTEXT_MESSAGES_MIN &&
    count <= CONTEXT_MESSAGES_MAX
      ? count
      : DEFAULT_CONTEXT_MESSAGES;
  return messages.length > n ? messages.slice(messages.length - n) : [...messages];
}

/**
 * v0.5 一轮对话的出站消息装配：
 * 工具声明按 JSON 体积估算并计入预算扣除，再按 token 预算从新到旧装配历史。
 */
export function buildTurnMessages(params: TurnMessageParams): {
  messages: ChatMessage[];
  stats: HistoryBudgetStats | null;
} {
  const { assistant, history, rag, images, contextWindow, toolDefs, lastCompletionTokens,
    summary, memoryBlock, constraintBlock, rulesBlock, workspaceBlock, workspaceSnippetsBlock, factsBlock, skillBlock, emotionBlock, card,
    globalAppendPrompt, cardNickname } = params;
  const plan = params.plan ?? null;
  // v4.11：高置信意图 → 主智能体行为提示（显式覆盖优先，否则从 ContextPlan 推导）
  const intentHintBlock =
    params.intentHintBlock ?? (plan ? buildIntentHintBlock(plan.intent) : null);
  return buildChatMessages(assistant, history, rag, images, {
    contextWindow: contextWindow ?? DEFAULT_CONTEXT_TOKEN_BUDGET,
    toolsTokens: toolDefs.length ? estimateTokens(JSON.stringify(toolDefs)) : 0,
    lastCompletionTokens,
    summary,
    memoryBlock,
    constraintBlock: constraintBlock ?? null,
    rulesBlock: rulesBlock ?? null,
    workspaceBlock: workspaceBlock ?? null,
    workspaceSnippetsBlock: workspaceSnippetsBlock ?? null,
    factsBlock: factsBlock ?? null,
    skillBlock,
    emotionBlock,
    card,
    globalAppendPrompt: globalAppendPrompt ?? null,
    selfBlock: params.selfBlock ?? null,
    operatorBlock: params.operatorBlock ?? null,
    operatorSearchBlock: params.operatorSearchBlock ?? null,
    intentHintBlock,
    cardNickname: cardNickname ?? null,
    plan,
  });
}

/** 预算装配可观测：LangSmith context_budget span 记录各区块占用与裁剪情况 */
export async function recordBudgetSpan(
  stats: HistoryBudgetStats,
  traceParent: TraceHandle | null,
): Promise<void> {
  await traceAsync(
    { name: 'context_budget', runType: 'chain', parent: traceParent, inputs: stats },
    async () => stats,
  );
}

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
