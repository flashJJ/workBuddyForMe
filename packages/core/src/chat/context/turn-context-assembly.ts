import { RESEARCH_DEPTH_DEFAULT, type ResearchDepth } from '@wbfm/shared/constants';
import { PET_CHAT_SYSTEM_PROMPT } from '@wbfm/shared/schemas';
import { buildOpsModePrompt } from '@wbfm/shared/ops';
import type { ToolTraceEntry } from '@wbfm/shared/types';
import { resolveEffectiveContextWindow } from './window/effective-window';
import { buildContextPlan, isChitchatFastPath } from './context-plan';
import { resolveToolMessageBudget } from './context-budget';
import { resolveToolTurnLimits } from '../../tools/budget/turn-budget';
import { safeRecallEvent } from '../../memory/turn-memory';
import type { OrchestratorEvent } from '../base/types';
import { createSettingsService, resolveGlobalAppendPrompt } from '../../services/settings/settings-service';
import { buildEmotionStateBlock, EMOTION_DIRECTIVE_BLOCK } from '../../emotion/index';
import { buildObservationSceneBlock } from '../../observation/prompt';
import { loadTurnHistory } from './assembly/history';
import { assemblePromptBlocks } from './assembly/prompt';
import { assembleTurnMessages } from './assembly/tools';
import { buildProjectPromptBlock } from './project';
import { recallWorkspaceSnippets } from './assembly/workspace-recall';
import { recordBudgetSpan } from './turn-context';
import { toPetChatAssistant } from './pet';
import type {
  PreparedTurnContext,
  PrepareTurnContextParams,
} from './assembly/turn-assembly-types';
export type {
  PreparedTurnContext,
  PrepareTurnContextParams,
} from './assembly/turn-assembly-types';

/**
 * 回合上下文装配：历史/记忆召回（yield memories）→ 技能注入 → 工具声明/预算 → 出站消息。
 * v4.13：历史、system 区块与工具/消息装配下沉到 assembly/ 子模块。
 */
export async function* prepareTurnContext(
  params: PrepareTurnContextParams,
): AsyncGenerator<OrchestratorEvent, PreparedTurnContext> {
  const {
    deps,
    runtime,
    assistant,
    conversations,
    attachments,
    memory,
    conversationId,
    assistantMessageId,
    userContent,
    retrieved,
    intent,
    signal,
    traceParent,
    target,
    emotion,
  } = params;

  // v1.6：情绪双开关（app-settings + 助手表情开关）且服务已注入时才加情绪段。
  const appSettings = createSettingsService(deps).get();
  // v4.11：生效窗口与检索深度决定工具结果预算
  const contextWindow = resolveEffectiveContextWindow(target.model).effective;
  const researchDepth: ResearchDepth =
    appSettings.searchSettings?.researchDepth ?? RESEARCH_DEPTH_DEFAULT;
  const emotionEnabled =
    emotion !== undefined &&
    assistant.expressionEnabled &&
    appSettings.emotionEnabled !== false;
  // v2.0：关系等级独立于情绪协议开关——情绪关而养成开时，等级与称呼仍可读
  const relationshipEnabled = appSettings.relationshipEnabled !== false;
  const emotionState = emotion ? emotion.view() : null;
  const emotionBlock =
    emotionEnabled && emotionState
      ? `${buildEmotionStateBlock(emotionState)}\n\n${EMOTION_DIRECTIVE_BLOCK}`
      : null;
  const globalAppendPrompt = resolveGlobalAppendPrompt(appSettings);

  const loaded = await loadTurnHistory({
    deps,
    conversations,
    attachments,
    assistant,
    target,
    conversationId,
    assistantMessageId,
    intent,
    contextMessageCount: appSettings.contextMessageCount,
    preflightEnabled: appSettings.contextPreflightCompactEnabled !== false,
    signal,
    traceParent,
  });
  const activeConversation = loaded.conversation;
  // v6.3 M4：私聊回合用投影助手（只留 pet 工具、关闭工作记忆/知识库/技能）
  const petChat = activeConversation.kind === 'pet';
  // v7.56：桌宠指挥模式（ops）同为窄语境：投影助手关闭工作记忆/知识库/技能/项目约定
  const opsChat = activeConversation.kind === 'ops';
  const narrowChat = petChat || opsChat;
  const chatAssistant = narrowChat ? toPetChatAssistant(assistant) : assistant;
  // v7.40：项目约定块只注入工作会话；私聊 / 指挥模式 / 未分组不注入
  const projectBlock = narrowChat ? null : buildProjectPromptBlock(params.projectContext ?? null);
  // v4.19：高置信寒暄 + 短文本 + 无附件走快路径，跳过工具声明与记忆召回
  const fastChitchat = isChitchatFastPath(userContent, intent, loaded.imageMap.size > 0);

  // v0.5 M3：长期记忆召回（按助手开关门控，失败静默，命中时下发 memories 事件）
  const recalledMemories = chatAssistant.memoryEnabled && !fastChitchat
    ? yield* safeRecallEvent({
        memory,
        query: userContent,
        assistantId: assistant.id,
        conversationId,
        signal,
        traceParent,
      })
    : [];

  // v5.3：工作区笔记片段召回；失败静默，不影响结构化记忆与回答
  let workspaceSnippetsBlock: string | null = null;
  if (chatAssistant.memoryEnabled && !fastChitchat) {
    workspaceSnippetsBlock = yield* recallWorkspaceSnippets(deps, assistant.id, userContent);
  }

  // v5.12：本轮最后一条用户消息，供跨会话片段检索
  const userQuery = [...loaded.history].reverse().find((item) => item.role === 'user')?.content;
  const blocks = assemblePromptBlocks({
    deps,
    assistant: chatAssistant,
    conversations,
    emotionState,
    recalledMemories,
    contextWindow,
    conversationId,
    intent,
    relationshipEnabled,
    petChat: narrowChat,
    projectId: activeConversation.kind === 'work' ? (activeConversation.projectId ?? null) : null,
    ...(userQuery ? { userQuery } : {}),
  });

  // v4.8：意图 → 块配额（低置信度回落默认，保持旧行为）
  const plan = buildContextPlan({
    intent,
    contextWindow,
    estimatedHistoryTokens: loaded.historyEstimate,
  });
  const lastCompletionTokens =
    conversations.lastAssistantUsage(conversationId)?.completionTokens ?? null;
  // v7.67 M3：短 TTL 观察摘要仅用于用户追问引用；ops 指挥模式不注入
  const observationBlock = opsChat ? null : buildObservationSceneBlock(deps.observationScene?.() ?? null);
  const assembled = assembleTurnMessages({
    runtime,
    assistant: chatAssistant,
    effectiveAssistant: blocks.effectiveAssistant,
    petChat: narrowChat,
    opsChat,
    lean: blocks.lean,
    supportsTools: target.provider.supportsTools && !fastChitchat,
    plan,
    planBlock: blocks.planBlock,
    history: loaded.history,
    retrieved: retrieved ?? null,
    imageMap: loaded.imageMap,
    contextWindow,
    lastCompletionTokens,
    conversation: activeConversation,
    memoryBlock: blocks.memoryBlock,
    constraintBlock: blocks.constraintBlock,
    rulesBlock: blocks.rulesBlock,
    workspaceBlock: blocks.workspaceBlock,
    workspaceSnippetsBlock,
    factsBlock: blocks.factsBlock,
    skillBlock: blocks.combinedBlock,
    projectBlock,
    emotionBlock,
    card: blocks.card,
    // v6.3 M4：私聊追加独立提示词（与全局追加共存）；v7.56：指挥模式追加注册表生成的只读指引
    globalAppendPrompt: petChat
      ? [PET_CHAT_SYSTEM_PROMPT, globalAppendPrompt].filter(Boolean).join('\n\n')
      : opsChat
        ? [buildOpsModePrompt(), globalAppendPrompt].filter(Boolean).join('\n\n')
        : globalAppendPrompt,
    selfBlock: blocks.selfBlock,
    operatorBlock: blocks.operatorBlock,
    operatorSearchBlock: blocks.operatorSearchBlock,
    cardNickname: blocks.cardNickname,
    observationBlock,
  });  const { outgoing, budgetStats } = assembled;
  if (budgetStats) {
    await recordBudgetSpan(budgetStats, traceParent);
    // v4.8：本地上下文快照（只存 token 统计，不存正文）
    deps.events?.recordChat(conversationId, 'context_snapshot', {
      intent,
      fastChitchat,
      contextWindow,
      usableWindow: budgetStats.contextWindow,
      systemTokens: budgetStats.systemTokens,
      toolsTokens: budgetStats.toolsTokens,
      reserveTokens: budgetStats.reserveTokens,
      historyBudget: budgetStats.historyBudget,
      historyTokens: budgetStats.estimatedHistoryTokens,
      keptMessages: budgetStats.keptMessages,
      droppedMessages: budgetStats.droppedMessages,
      truncated: budgetStats.truncated,
    });
  }
  // v0.7 M1：向工具上下文透传视觉能力（screen_snapshot 据此决定是否携带截图图片）
  const toolCtx = runtime.createContext(chatAssistant, signal, {
    visionCapable: target.model.capabilities.includes('vision'),
    conversationId,
    ...(opsChat ? { opsMode: true } : {}),
    webFetchMaxBytes: appSettings.searchSettings?.fetchMaxBytes,
    // v4.11：首块正文长度跟随检索深度（read_fetched 续读也用同一尺寸）
    webFetchFirstChunkChars: resolveToolTurnLimits(contextWindow, researchDepth).perPageChars,
  });
  // v1.1：工具结果入模预算按本轮模型窗口装配下发（压缩器不读全局状态）
  const toolMessageBudgetTokens = resolveToolMessageBudget(contextWindow);
  const trace: ToolTraceEntry[] = [];
  const citations = retrieved?.citations ?? [];

  return {
    conversation: activeConversation,
    toolMap: assembled.toolMap,
    toolDefs: assembled.toolDefs,
    ...(assembled.capabilityView ? { capabilityView: assembled.capabilityView } : {}),
    outgoing,
    toolCtx,
    emotionEnabled,
    toolMessageBudgetTokens,
    researchDepth,
    contextWindow,
    trace,
    citations,
    fastChitchat,
  };
}
