import type { ParsedCharacterCard } from '@wbfm/shared/character-card';
import type { ContextPlan } from '@wbfm/shared/schemas';

/** v5.3：从 prompt.ts 拆出的系统提示词/预算选项，避免主文件超行。 */

export interface BuildPromptOptions {
  /** 助手当前选用卡；null/缺省 = 回落 assistant.systemPrompt（默认卡/旧数据） */
  card?: ParsedCharacterCard | null;
  /** 固定位于身份卡之后、情绪段之前 */
  globalAppendPrompt?: string | null;
  /** v7.40：项目约定块（仅背景数据，不授予权限） */
  projectBlock?: string | null;
  /** v5.8：她的自我块（位于全局追加之后、意图倾向之前） */
  selfBlock?: string | null;
  /** v5.12：操作者近况块（位于她的自我之后、意图倾向之前） */
  operatorBlock?: string | null;
  /** v5.12：跨会话相关片段（位于近况之后） */
  operatorSearchBlock?: string | null;
  /** v4.11：高置信意图的行为倾向，位于全局追加之后、情绪段之前（只加引导） */
  intentHintBlock?: string | null;
  /** v2.0：当前关系等级已解锁的用户称呼（由组装侧经闸门计算后传入） */
  cardNickname?: string | null;
  /** v2.0 M2：共同经历关系记忆软引用段 */
  relationshipMemoryBlock?: string | null;
  /** v2.26 P1：硬约束块，位于人设/情绪之后、事实之前 */
  constraintBlock?: string | null;
  /** v5.4：已验证规则块，位于硬约束之后、工作区与事实之前 */
  rulesBlock?: string | null;
  /** v5.3：工作区 dashboard + 目录，位于硬约束之后、事实之前 */
  workspaceBlock?: string | null;
  /** v5.3：工作区召回片段，位于长期记忆之后 */
  workspaceSnippetsBlock?: string | null;
  /** v2.26 P1：结构化事实块，位于摘要之前 */
  factsBlock?: string | null;
  /** v7.67 M3：短 TTL 观察摘要块（位于事实之后、摘要之前；不可信屏幕数据） */
  observationBlock?: string | null;
}

export interface ChatBudgetOptions {
  contextWindow: number;
  toolsTokens: number;
  lastCompletionTokens: number | null;
  summary?: string | null;
  memoryBlock?: string | null;
  constraintBlock?: string | null;
  rulesBlock?: string | null;
  workspaceBlock?: string | null;
  workspaceSnippetsBlock?: string | null;
  factsBlock?: string | null;
  skillBlock?: string | null;
  emotionBlock?: string | null;
  card?: ParsedCharacterCard | null;
  globalAppendPrompt?: string | null;
  /** v7.40：项目约定块 */
  projectBlock?: string | null;
  selfBlock?: string | null;
  /** v5.12：操作者近况块（跨助手最近会话概况） */
  operatorBlock?: string | null;
  /** v5.12：跨会话相关片段（按当前用户消息检索） */
  operatorSearchBlock?: string | null;
  /** v7.67 M3：短 TTL 观察摘要块 */
  observationBlock?: string | null;
  intentHintBlock?: string | null;
  cardNickname?: string | null;
  plan?: ContextPlan | null;
}
