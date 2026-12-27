import { DEFAULT_CONTEXT_TOKEN_BUDGET, CONTEXT_MESSAGES_MIN, CONTEXT_MESSAGES_MAX, DEFAULT_CONTEXT_MESSAGES } from '@wbfm/shared/constants';
import { type Assistant, type Message } from '@wbfm/shared/types';
import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import type { ContextPlan } from '@wbfm/shared/schemas';
import { traceAsync, type ChatMessage, type ToolDefinition, type TraceHandle } from '@wbfm/ai';
import type { RagContext } from '../base/types';
import type { ResolvedImage } from '../../services/assistant/attachment-service';
import { buildChatMessages } from './prompt';
import { buildIntentHintBlock } from './context-plan';
import { estimateTokens, type HistoryBudgetStats } from './context-budget';
export { compactIfNeeded, runPostTurnCompaction } from './compression/turn-compaction';
export type { CompactionParams, CompactionResult } from './compression/turn-compaction';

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
  /** v7.40：项目约定块（仅项目工作会话、非空才传） */
  projectBlock?: string | null;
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
  /** v7.67 M3：短 TTL 观察摘要块 */
  observationBlock?: string | null;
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
    projectBlock: params.projectBlock ?? null,
    selfBlock: params.selfBlock ?? null,
    operatorBlock: params.operatorBlock ?? null,
    operatorSearchBlock: params.operatorSearchBlock ?? null,
    intentHintBlock,
    cardNickname: cardNickname ?? null,
    plan,
    observationBlock: params.observationBlock ?? null,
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
