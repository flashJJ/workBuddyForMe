import { CONTEXT_QUOTA_FACTS } from '@wbfm/shared/constants';
import type { Assistant } from '@wbfm/shared/types';
import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import type { TurnIntent } from '@wbfm/shared/schemas';
import { createCharacterCardRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../../services/base/deps';
import type { ConversationService } from '../../../services/assistant/conversation-service';
import type { RecalledMemory } from '../../../memory/memory-service-types';
import {
  formatConstraintBlock,
  formatMemoryBlock,
  formatVerifiedRulesBlock,
} from '../../../memory/turn-memory';
import { createMemoryWorkspaceService, isMemoryWorkspaceEnabled } from '../../../workspace/memory';
import { buildConversationFactsBlock } from '../conversation-facts-block';
import { isLeanTurn } from '../context-plan';
import {
  buildSkillPromptBlock,
  mergeSkillAllowedTools,
} from '../../../skills/skill-assembly';
import { resolveEffectiveSkillScope } from '@wbfm/shared/capability-scope';
import { readCapabilityScopeFromDb } from '../../../tools/capability-view/runtime-scope';
import { resolveUnlockedNickname } from '../persona-prompt';
import { buildPlanPromptBlock } from '../../../work-plan/plan-prompt';
import { buildCheckpointPromptBlock } from '../../../work-plan/task-checkpoint';
import { buildProgressBlockForConversation } from '../../../task-progress';
import { isProgressQuery } from '../../../task-control/intent';
import { displayLevelOf, type EmotionService } from '../../../emotion/index';
import { createSettingsService } from '../../../services/settings/settings-service';
import { buildSelfBlock } from '../../../self/self-prompt';
import { buildOperatorOverview, buildOperatorSearchBlock } from '../../../self/operator';

/** 情绪状态快照（EmotionState 未从 emotion barrel 导出，用服务读侧签名推导） */
type EmotionStateSnapshot = ReturnType<EmotionService['view']>;

export interface AssemblePromptBlocksParams {
  deps: ServiceDeps;
  assistant: Assistant;
  conversations: ConversationService;
  emotionState: EmotionStateSnapshot | null;
  /** 本轮召回的长期记忆（已排除约束条目的块由本函数处理） */
  recalledMemories: RecalledMemory[];
  contextWindow: number;
  conversationId: string;
  intent: TurnIntent;
  /** v2.0：关系功能是否开启（关闭时不注入等级称呼） */
  relationshipEnabled: boolean;
  /** v5.12：本轮用户消息，用于跨会话片段检索 */
  userQuery?: string;
  /** v6.3 M4：私聊回合——不注入技能/计划/工作近况 */
  petChat?: boolean;
  /** v7.53：项目能力收紧（项目 ID；仅工作会话传入） */
  projectId?: string | null;
}

export interface AssembledPromptBlocks {
  memoryBlock: string | null;
  constraintBlock: string | null;
  /** v5.4：用户已确认的规则，位于硬约束之后、工作区与事实之前 */
  rulesBlock: string | null;
  workspaceBlock: string | null;
  factsBlock: string | null;
  /** v2.8：目标/计划/待办折叠块（技能裁剪回退时单独重装） */
  planBlock: string;
  /** 技能提示词块（未裁剪时与 planBlock 合并为 combinedBlock） */
  skillBlock: string | null;
  combinedBlock: string | null;
  lean: boolean;
  effectiveAssistant: Assistant;
  /** v5.8：她的自我块（全局追加之后、意图倾向之前） */
  selfBlock: string | null;
  /** v5.12：操作者近况块（她的自我之后、意图倾向之前） */
  operatorBlock: string | null;
  /** v5.12：跨会话相关片段（近况之后） */
  operatorSearchBlock: string | null;
  card: ParsedCharacterCard | null;
  cardNickname: string | null;
}

/**
 * 回合 system 区块组装：记忆/约束/事实/计划/技能/角色卡/称呼。
 * v4.13 从 turn-context-assembly 拆出，纯读取，不产生事件或写库。
 */
export function assemblePromptBlocks(
  params: AssemblePromptBlocksParams,
): AssembledPromptBlocks {
  const {
    deps,
    assistant,
    conversations,
    emotionState,
    recalledMemories,
    contextWindow,
    conversationId,
    intent,
    relationshipEnabled,
  } = params;

  const memoryBlock = formatMemoryBlock(
    recalledMemories.filter((item) => item.kind !== 'constraint' && item.kind !== 'rule'),
  );
  // v2.26 P1：硬约束与结构化事实独立成块（事实先于摘要注入）
  const constraintBlock = formatConstraintBlock(recalledMemories);
  // v5.4：未验证规则已被召回门控排除；这里只把 confirmed 规则单独成段
  const rulesBlock = formatVerifiedRulesBlock(recalledMemories);
  // v5.3：工作区 dashboard/目录；片段由回合装配在召回后注入
  const workspaceBlock =
    assistant.memoryEnabled && isMemoryWorkspaceEnabled(deps)
      ? createMemoryWorkspaceService(deps).buildPromptBlock(assistant.id).block
      : null;
  const checkpoint = deps.workPlans?.activeCheckpoint(conversationId) ?? null;
  const checkpointBlock = checkpoint ? buildCheckpointPromptBlock(checkpoint) : null;
  // v7.37：混合消息命中进度问询且当前会话/助手有活跃任务时，按需注入只读进度块（D-4）
  const progressBlock =
    !params.petChat && params.userQuery && isProgressQuery(params.userQuery)
      ? buildProgressBlockForConversation(deps, { conversationId, assistantId: assistant.id })
      : null;
  const factsBlock =
    [
      checkpointBlock,
      progressBlock,
      buildConversationFactsBlock(
        conversations.listFacts(conversationId),
        Math.floor(contextWindow * CONTEXT_QUOTA_FACTS),
      ),
    ]
      .filter((item): item is string => Boolean(item?.trim()))
      .join('\n\n') || null;

  // v0.6 M3：启用技能——提示词模板注入 system；预绑定工具与助手白名单取并集
  // v2.4 M4：助手级勾选优先（空数组=跟随全局全部启用技能）
  // v7.53：技能选择委托 shared 有效技能解析（全局默认/三态/项目收紧同源）
  // 轻量回合（高置信寒暄/澄清）：不注入技能提示词与流程工具声明，降低首字前缀
  const lean = isLeanTurn(intent);
  const enabledSkills = (() => {
    if (lean || params.petChat) return [];
    const allSkills = deps.skills?.getEnabledSkills() ?? [];
    if (allSkills.length === 0) return [];
    const scopeSettings = readCapabilityScopeFromDb(deps.db);
    const scope = resolveEffectiveSkillScope({
      assistant: {
        enabledTools: assistant.enabledTools,
        skillNames: assistant.skillNames,
        knowledgeBaseIds: assistant.knowledgeBaseIds,
      },
      assistantScopes: assistant.id
        ? scopeSettings.assistantScopes[assistant.id] ?? null
        : null,
      globalDefaults: scopeSettings.globalDefaults,
      enabledSkillNames: allSkills.map((skill) => skill.name),
      projectScope: params.projectId
        ? scopeSettings.projectScopes[params.projectId] ?? null
        : null,
    });
    const active = new Set(scope.available);
    return allSkills.filter((skill) => active.has(skill.name));
  })();
  const skillBlock = lean ? null : buildSkillPromptBlock(enabledSkills);
  // v2.8：当前目标 / 计划 / 待办折叠进 system（未批准计划标注待评审）
  // v6.3 M4：私聊不注入工作计划
  const planBlock =
    !params.petChat && deps.workPlans
      ? buildPlanPromptBlock(deps.workPlans.activeContext(conversationId))
      : '';
  const combinedBlock =
    [planBlock, skillBlock].filter((item): item is string => Boolean(item?.trim())).join('\n\n') ||
    null;
  const effectiveAssistant = mergeSkillAllowedTools(assistant, enabledSkills);

  // v1.8：解析助手当前角色卡；悬挂引用（卡已删/旧档残缺）静默回落默认卡，不阻断对话
  const card: ParsedCharacterCard | null = assistant.cardId
    ? createCharacterCardRepository(deps.db).findById(assistant.cardId)?.parsed ?? null
    : null;

  // v2.0：等级称呼组装前闸门——关系功能开启且有已解锁称呼时才入 prompt，
  // 未解锁内容（高等级称呼）永不进 system 段（03 契约 §7.3）。
  const cardNickname =
    relationshipEnabled && card && emotionState
      ? resolveUnlockedNickname(
          card.nicknameByLevel,
          displayLevelOf(emotionState.relationship, emotionState.relation),
        )
      : null;

  // v5.12：她是独立角色——只由全局自我开关决定是否出场，不看助手记忆开关
  const appSettings = createSettingsService(deps).get();
  const selfBlock =
    appSettings.selfMemoryEnabled !== false
      ? buildSelfBlock(deps, {
          contextWindow,
          settings: appSettings,
          conversationId,
        })
      : null;
  // v5.12：她站在操作者这一层——跨助手最近会话概况（独立块，可单独裁剪）
  // v6.3 M4：私聊不注入工作近况与跨会话片段
  const operatorBlock =
    !params.petChat && appSettings.selfMemoryEnabled !== false
      ? buildOperatorOverview(deps, { conversationId, settings: appSettings })
      : null;
  // v5.12：按本轮用户消息，跨会话翻出相关旧片段（命中才注入）
  const operatorSearchBlock =
    !params.petChat && appSettings.selfMemoryEnabled !== false && params.userQuery?.trim()
      ? buildOperatorSearchBlock(deps, {
          query: params.userQuery,
          conversationId,
          settings: appSettings,
        })
      : null;

  return {
    memoryBlock,
    constraintBlock,
    rulesBlock,
    workspaceBlock,
    factsBlock,
    selfBlock,
    operatorBlock,
    operatorSearchBlock,
    planBlock,
    skillBlock,
    combinedBlock,
    lean,
    effectiveAssistant,
    card,
    cardNickname,
  };
}
