import type { Assistant, Conversation, Message } from '@wbfm/shared/types';
import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import type { ContextPlan } from '@wbfm/shared/schemas';
import type { ChatMessage, ToolDefinition } from '@wbfm/ai';
import type { RagContext } from '../../base/types';
import type { ResolvedImage } from '../../../services/assistant/attachment-service';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { SessionCapabilityView } from '../../../tools/capability-view';
import { toToolDefinitions, type ToolMap } from '../../../tools/types';
import { needsSkillTrim, type HistoryBudgetStats } from '../context-budget';
import { buildTurnMessages } from '../turn-context';

export interface AssembleTurnMessagesParams {
  runtime: ToolRuntime;
  /** 原始助手（技能裁剪回退时的核心工具集） */
  assistant: Assistant;
  /** 合并技能白名单后的助手 */
  effectiveAssistant: Assistant;
  lean: boolean;
  supportsTools: boolean;
  plan: ContextPlan;
  /** 技能裁剪回退时只保留计划块 */
  planBlock: string;
  history: Message[];
  retrieved: RagContext | null;
  imageMap: Map<string, ResolvedImage>;
  contextWindow: number;
  lastCompletionTokens: number | null;
  conversation: Conversation;
  memoryBlock: string | null;
  constraintBlock: string | null;
  /** v5.4：已验证规则块 */
  rulesBlock: string | null;
  workspaceBlock: string | null;
  workspaceSnippetsBlock: string | null;
  factsBlock: string | null;
  /** 已合并计划块的技能提示词块 */
  skillBlock: string | null;
  emotionBlock: string | null;
  card: ParsedCharacterCard | null;
  globalAppendPrompt: string | null;
  /** v7.40：项目约定块（仅项目工作会话） */
  projectBlock?: string | null;
  selfBlock: string | null;
  /** v5.12：操作者近况块 */
  operatorBlock: string | null;
  /** v5.12：跨会话相关片段 */
  operatorSearchBlock: string | null;
  cardNickname: string | null;
  /** v6.3 M4：私聊回合不注入已发布流程工具 */
  petChat?: boolean;
  /** v7.56：桌宠指挥模式（只读诊断窄语境工具面） */
  opsChat?: boolean;
  /** v7.67 M3：短 TTL 观察摘要块（过期/敏感为空） */
  observationBlock?: string | null;
}

export interface AssembledTurnMessages {
  outgoing: ChatMessage[];
  budgetStats: HistoryBudgetStats | null;
  /** 最终生效的工具集（技能被裁剪时为助手核心工具集） */
  toolMap: ToolMap;
  toolDefs: ToolDefinition[];
  /** v7.36-22：与 toolMap 同源的能力视图（发现与执行共用） */
  capabilityView?: SessionCapabilityView;
}

/**
 * 工具声明 + 出站消息装配：先按技能增强工具集装一次，
 * 小窗口下原文预算被挤到下限时裁技能再装一次（v4.8.1）。
 */
export function assembleTurnMessages(
  params: AssembleTurnMessagesParams,
): AssembledTurnMessages {
  const build = (map: ToolMap, defs: ToolDefinition[], skillPrompt: string | null) =>
    buildTurnMessages({
      assistant: params.assistant,
      history: params.history,
      rag: params.retrieved,
      images: params.imageMap,
      contextWindow: params.contextWindow,
      toolDefs: defs,
      lastCompletionTokens: params.lastCompletionTokens,
      summary: params.conversation.summary,
      memoryBlock: params.memoryBlock,
      constraintBlock: params.constraintBlock,
      rulesBlock: params.rulesBlock,
      workspaceBlock: params.workspaceBlock,
      workspaceSnippetsBlock: params.workspaceSnippetsBlock,
      factsBlock: params.factsBlock,
      skillBlock: skillPrompt,
      emotionBlock: params.emotionBlock,
      card: params.card,
      globalAppendPrompt: params.globalAppendPrompt,
      projectBlock: params.projectBlock ?? null,
      selfBlock: params.selfBlock,
      operatorBlock: params.operatorBlock,
      operatorSearchBlock: params.operatorSearchBlock,
      cardNickname: params.cardNickname,
      plan: params.plan,
      observationBlock: params.observationBlock ?? null,
    });

  const includeFlows = !params.lean && !params.petChat && !params.opsChat;
  const buildToolsFor = (assistant: Assistant) => {
    if (typeof params.runtime.buildToolsView === 'function') {
      const conversationKind =
        params.conversation.kind === 'pet'
          ? 'pet'
          : params.conversation.kind === 'ops'
            ? 'ops'
            : 'work';
      const builtTools = params.runtime.buildToolsView(assistant, params.supportsTools, {
        includeFlows,
        projectId: params.conversation.kind === 'work' ? (params.conversation.projectId ?? null) : null,
        conversationKind,
      });
      return { toolMap: builtTools.map, capabilityView: builtTools.view };
    }
    return {
      toolMap: params.runtime.buildTools(assistant, params.supportsTools, { includeFlows }),
      capabilityView: undefined,
    };
  };
  const first = buildToolsFor(params.effectiveAssistant);
  let activeToolMap = first.toolMap;
  let capabilityView = first.capabilityView;
  let built = build(activeToolMap, toToolDefinitions([...activeToolMap.values()]), params.skillBlock);
  // v4.8.1：小窗口下原文预算被技能块/技能工具挤到下限以下时，先裁技能再装一次
  if (needsSkillTrim(built.stats)) {
    const core = buildToolsFor(params.assistant);
    activeToolMap = core.toolMap;
    capabilityView = core.capabilityView;
    built = build(activeToolMap, toToolDefinitions([...activeToolMap.values()]), params.planBlock || null);
  }
  return {
    outgoing: built.messages,
    budgetStats: built.stats,
    toolMap: activeToolMap,
    toolDefs: toToolDefinitions([...activeToolMap.values()]),
    ...(capabilityView ? { capabilityView } : {}),
  };
}
