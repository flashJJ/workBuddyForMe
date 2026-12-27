import type {
  DocumentSource,
  DocumentStatus,
  MessageFeedback,
  MessageRole,
  MessageStatus,
  ModelCapability,
  OcrEngine,
  OcrStatus,
  ProviderProtocol,
  Theme,
  ThemeId,
  Language,
} from '../constants/index';
import type { ContentPart } from './content-part';
import type { MemoryNotice } from './memory';
import type { EventSettingsFields } from '../events/event-settings';
import type { LocalModeSettingsFields } from './local-mode-settings';
import type { SubagentCliSettingsFields } from './subagent-settings';
import type { CapabilitySignatureSettingsFields } from './capability-settings';
import type { AgentGovernanceSettingsFields } from './agent-settings';
import type { ChatContextSettingsFields } from './chat-context-settings';
import type { SelfSettingsFields } from './self/settings';
import type { InteractionGraphEntry } from '../schemas/interaction/interaction-graph';
import type { ToolTraceEntry } from './tool';
import type { StagePlan } from './stage-plan';
import type { SearchSettings } from './search';
export interface Timestamped { createdAt: string; updatedAt: string; }
export interface Provider extends Timestamped {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  /** 脱敏后的 Key（如 sk-****ab12），未配置时为 null */
  apiKeyMasked: string | null;
  enabled: boolean;
  sortOrder: number;
}
export interface ProviderModel {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  capabilities: ModelCapability[];
  contextWindow: number | null;
  createdAt: string;
}
/** 供应商远端模型发现项（v0.5）：contextLength 为自动探测的上下文长度，无法探测时为 null。 */
export interface DiscoveredModel { id: string; contextLength: number | null; }
export interface Assistant extends Timestamped {
  id: string;
  name: string;
  emoji: string | null;
  color: string | null;
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number | null;
  /** 绑定 models.id；null 表示跟随系统默认对话模型 */
  modelId: string | null;
  fallbackModelId?: string | null; // v4.18 A 线：助手级备用模型（null/缺省=不自动切换）
  /** v4.19：备用模型链（顺序即切换顺序；缺省时回落到 fallbackModelId） */ fallbackModelIds?: string[];
  /** v1.4：协作三角色模型覆盖（null=逐级回落：角色覆盖→助手 modelId→系统默认） */
  plannerModelId: string | null; executorModelId: string | null; reviewerModelId: string | null;
  /** v1.5：绑定 knowledge_bases.id（支持多库联合检索）；v7.52：空数组=不额外绑定（默认继承全局默认知识库，全局默认空时即纯对话） */
  knowledgeBaseIds: string[];
  /** v0.2/v0.6：工具白名单（空=纯对话）；元素为内置工具名或 mcp:<server>:<tool> */
  enabledTools: string[];
  /** v2.4 M4：助手级技能勾选（空=跟随全局；非空=只注入这些且仍需全局启用） */
  skillNames: string[];
  /** v0.2：绑定知识库时是否每轮强制检索（兼容开关；关闭后由模型经 knowledge_search 自主决策） */
  retrieveAlways: boolean;
  /** v0.5：该助手是否启用长期记忆提取/召回（默认开） */
  memoryEnabled: boolean;
  /** v1.0 M3：回复中允许插入 [joy] 等表情指令标签（驱动 Live2D 形象；默认开） */
  expressionEnabled: boolean;
  /** v1.7：人格四权重 0..1（v024 列，老库默认 0.5；驱动剧情 branch 支线） */
  personalityFrankness: number;
  personalityTsundere: number;
  personalityShy: number; personalityTolerance: number;
  /** v1.8：当前选用的角色卡 id（v026 列；null=默认卡） */
  cardId: string | null;
  stagePlan: StagePlan | null;
  isBuiltin: boolean;
  sortOrder: number;
}
export interface Conversation extends Timestamped {
  id: string;
  assistantId: string;
  title: string;
  lastMessageAt: string | null;
  /** v0.5：较早轮次的递归摘要（NULL=未压缩），随 system prompt 注入 */ summary: string | null;
  /** v0.5：已折叠进摘要的最早消息条数（累计） */
  summaryTurns: number;
  modelId: string | null;
  tokenBudget?: number | null; // v4.18：会话 token 预算（null/缺省=不限制）
  /** v4.19：会话级备用模型覆盖（null/缺省=跟随助手） */ fallbackModelId?: string | null;
  kind?: 'work' | 'pet' | 'ops'; // v6.3 M4：工作台/私聊；v7.56：ops=桌宠指挥模式（只读诊断窄语境）
  projectId?: string | null; pinned?: boolean; archivedAt?: string | null; // v7.40：所属项目 / 置顶 / 归档（null=未分组）
}
export interface Citation {
  documentId: string;
  documentName: string;
  /** 文档内片段序号（从 0，仅定位用；网页结果无分片固定 0） */
  ordinal: number;
  /** v2.27：展示编号（从 1 连续唯一，与资料块 [n] 对应；旧消息缺省时前端按位置兜底） */
  citeIndex?: number;
  snippet?: string;
  /** v0.3：网页剪藏来源；存在时引用角标可悬停看 URL、点击新开原文 */
  sourceUrl?: string | null;
  /** v1.3：PDF 页码/文档段号（从 1；无则 null）+ 分片字符区间（静态条目可缺省） */
  pageNo?: number | null;
  paragraphNo?: number | null;
  charStart?: number;
  charEnd?: number;
  /** v1.3：引用来源层——普通分片/实体原句/文档要点（缺省视同 chunk） */
  staticKind?: 'chunk' | 'entity' | 'summary' | 'relation';
  /** v2.19：章节路径（最多 4 层）；旧引用缺省 */
  sectionPath?: string[];
  /** v2.19：表格序号（文档内从 1）；非表格引用缺省 */
  tableNo?: number;
  /** v2.19：数据行号（从 1，表头不计） */
  tableRow?: number;
  /** v2.19：Excel 风格单元格（如 C3） */
  tableCell?: string;
}
// v2.6：长期记忆类型迁至 ./memory（domain 重新导出保持公开面不变）
export { MEMORY_KINDS, MEMORY_STATUSES, MEMORY_RECALL_REASONS, MEMORY_VERIFICATION_STATUSES } from './memory';
export type { Memory, MemoryKind, MemoryStatus, MemoryRecallReason, MemoryNotice, MemoryVerificationStatus, MemoryEvidence, MemoryRuleSuggestion, MemoryReviewNotice, PendingMemoryConfirmations } from './memory';
export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  citations: Citation[];
  /** v0.2：本轮工具调用轨迹（过程展示/上下文重建用） */
  toolTrace: ToolTraceEntry[];
  /** v0.3：多模态片段（空数组 = 纯文本消息，回落 content） */
  contentParts: ContentPart[];
  /** v0.5 P1-2：用户对回答的反馈（仅助手消息）；再次点击同项取消 */
  feedback: MessageFeedback | null;
  feedbackAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  /** v2.28：本轮新记住的硬约束提示（仅前端 live 态，不落库） */
  memoryNotices?: MemoryNotice[];
  /** v4.18：首字前自动切换模型的可见提示（仅前端 live 态；刷新后看时间线事件） */
  modelSwitch?: { fromModelName: string; toModelName: string; reason: string; attempt: number };
  createdAt: string;
}

/** v0.3 聊天图片附件元数据（文件本体存数据根 attachments/，不入库） */
export interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  contentHash: string;
  createdAt: string;
}
export interface KnowledgeBase extends Timestamped {
  id: string;
  name: string;
  description: string;
  chunkSize: number;
  chunkOverlap: number;
  documentCount: number;
}
export interface DocumentRecord {
  id: string;
  knowledgeBaseId: string;
  filename: string;
  fileType: string;
  byteSize: number;
  contentHash: string;
  status: DocumentStatus;
  /** v0.3：upload=本地上传，webpage=网页剪藏 */
  source: DocumentSource;
  /** v0.3：剪藏来源页地址，本地上传为 null */
  sourceUrl: string | null;
  /** v0.4：OCR 状态；非扫描件为 null */
  ocrStatus: OcrStatus | null;
  /** v0.4：实际使用的 OCR 引擎；未走 OCR 为 null */
  ocrEngine: OcrEngine | null;
  errorMessage: string | null;
  chunkCount: number;
  /** v2.29：成功落库时的解析器版本，落后即待重建 */
  parseVersion: number;
  createdAt: string;
  indexedAt: string | null;
  /** v1.3：知识编译状态机（skipped/queued/running/ready/failed）+ 世代/时间/错误 */
  compileStatus?: 'skipped' | 'queued' | 'running' | 'ready' | 'failed';
  compiledAt?: string | null;
  compileError?: string | null;
  compileGeneration?: number;
}
export interface AppSettings
  extends EventSettingsFields,
    LocalModeSettingsFields,
    SubagentCliSettingsFields,
    CapabilitySignatureSettingsFields,
    AgentGovernanceSettingsFields, ChatContextSettingsFields, SelfSettingsFields {
  defaultChatModelId: string | null;
  defaultEmbeddingModelId: string | null;
  theme: Theme;
  /** v1.8 命名主题（缺省 stellar；与 theme 三态正交，stellar 时三态决定亮暗） */
  themeId?: ThemeId;
  language: Language;
  /** 是否已完成首次启动向导（v1.2 起；仅老用户由 v016 迁移回填为 true） */
  hasOnboarded: boolean;
  /** v1.3：混合检索（向量+FTS+规则重排）开关，缺省视为 true */
  hybridRetrievalEnabled?: boolean;
  /** v1.3：向量相似度软下限（0-1），缺省由 core 给 0.55 */
  retrievalMinSimilarity?: number;
  /** v1.3：RAG 注入片段上限，缺省由 core 给 8 */
  retrievalMaxChunks?: number;
  /** v2.29：关系检索多跳上限（1–3 跳 / 4–24 边；缺省 2/12） */
  knowledgeRelationMaxHops?: number;
  knowledgeRelationMaxEdges?: number;
  /** v1.3：编译优先检索路由（静态知识层前置），缺省视为 true */
  compileRoutingEnabled?: boolean;
  /** v1.3 M4：摄入后自动入队编译（缺省视为 true） */
  autoCompile?: boolean;
  /** v1.3 M4：编译 LLM 增强（缺省 false；规则通道零模型调用） */
  compileWithLlm?: boolean;
  /** v1.3 M4：编译增强所用对话模型（null=跟随默认对话模型） */
  compileModelId?: string | null;
  /** v1.6：情绪/关系内核总开关（缺省视为 true；与助手 expressionEnabled 同时为真才生效） */
  emotionEnabled?: boolean;
  /** v2.0：关系等级养成开关（缺省 true）；关闭后等级演算/检查点/展示与解锁冻结，不影响 intimacy/trust 原始分 */
  relationshipEnabled?: boolean;
  /** v1.6 M5：互动本地短句开关（缺省 true；关闭后摸头/久别迎接不再说话） */
  interactionLinesEnabled?: boolean;
  /** v2.2：勿扰时段开关（缺省视为 true，即 23:00–06:00 内不响应桌宠交互） */
  doNotDisturbEnabled?: boolean;
  /** v2.2：勿扰起始小时 0–23（含），缺省 23 */
  doNotDisturbStartHour?: number;
  /** v2.2：勿扰结束小时 0–23（不含），缺省 6 */
  doNotDisturbEndHour?: number;
  /**
   * v2.3：交互动画图的用户覆盖条目（缺省空 = 只用内置图）。
   * 覆盖条目排在内置图之前生效，内置图仍兜底，保证任何状态下都有可播动作。
   */
  interactionGraphOverrides?: InteractionGraphEntry[];
  /**
   * v2.3：被停用的内置动画图条目 id（缺省空 = 内置条目全部生效）。
   * 停用某触发键的全部条目后该交互不再有动作（「查不到返回空」）。
   */
  interactionGraphDisabledEntryIds?: string[];
  // v2.4 M1 演示模式/T7 TTFV 经 LocalModeSettingsFields 交叉引入（见 ./local-mode-settings）；
  // v1.7 事件三字段经 EventSettingsFields 交叉引入（见 ../events/event-settings）
  /** v1.8 M3：上下文条数 2–50（缺省 DEFAULT_CONTEXT_MESSAGES=20；服务端钳制） */
  contextMessageCount?: number;
  /** v1.8 M3：全局追加提示词（角色卡之后、情绪段之前；空串=无） */
  globalAppendPrompt?: string;
  /** v1.8 M3：全局追加开关（内容为空时无效；缺省 false） */
  globalAppendPromptEnabled?: boolean;
  /** v1.8 M4：音色收藏（M3 冻结契约，M4 才有 UI） */
  voiceFavorites?: VoiceFavorite[];
  /** v2.7：桌宠工作汇报总开关（缺省 true；关闭后不订阅 task/flow/agent 工作信号） */
  workSignalEnabled?: boolean;
  /** v2.7：工作气泡模式（缺省 auto；always 常驻，hidden 不显示） */
  workBubbleMode?: 'auto' | 'always' | 'hidden';
  /** v2.7：完成提示音（缺省 true） */
  workSoundDone?: boolean;
  /** v2.7：错误提示音（缺省 true） */
  workSoundError?: boolean;
  /** v2.7：待审批提示音（缺省 true） */
  workSoundApproval?: boolean;
  /** v2.7：减少动态（关闭气泡脉冲/完成抖动；缺省 false） */
  workReduceMotion?: boolean;
  /** v2.7：待机节奏（缺省 standard；quiet/lively 调整桌宠休息间隔） */
  workIdlePacing?: 'quiet' | 'standard' | 'lively';
  /** v5.2：工具宿主沙箱策略（缺省 sandbox；服务端读取时钳制） */
  sandboxSettings?: import('../schemas/flow/sandbox').SandboxSettings;  /** v2.17：联网搜索（缺省关闭；仅影响 web_search 工具） */ searchSettings?: SearchSettings;
  /** v2.28：记忆审计保留期（30/90/180；0=永久；缺省 90） */ memoryEventRetentionDays?: number;
  /** v5.3：记忆工作区开关/dreaming/信任/预算（缺省由 core 读常量） */ memoryWorkspaceEnabled?: boolean; memoryWorkspaceDreamingEnabled?: boolean; memoryWorkspaceAutoApproveT1?: boolean; memoryWorkspaceT1ReviewHours?: number; memoryWorkspaceDailyTokenBudget?: number; memoryWorkspaceDashboardMaxTokens?: number; memoryWorkspaceRecallMaxTokens?: number; memoryWorkspaceMaxFileBytes?: number; memoryWorkspaceMaxTotalBytes?: number; memoryWorkspaceMaxFiles?: number; memoryWorkspaceRevisionRetention?: number;
  /** v4.4 M1：背景与壁纸（main/stage/pet 三作用域；主窗口含聊天/整屏互斥模式） */ background?: import('../schemas/media/background').BackgroundSettingsUpdate; /** v6.2 M4：观众侧舞台偏好（镜头/灯光/衣橱试点；脚本 cue 仍可覆盖） */ stagePreferences?: import('../schemas/ops/stage-preferences').StagePreferences;
}
/** v1.8 M4：音色收藏条目（形状随 settings 持久化） */
export interface VoiceFavorite {
  id: string;
  label: string;
  providerId: string;
  modelId: string;
  voice: string;
}
// v0.6 M3 本地技能包；技能类型 v1.7 起拆至 ./skill，MCP 领域类型见 ./mcp。
export type {
  SkillPromptTemplate,
  SkillExample,
  SkillManifest,
  SkillDiskEntry,
  SkillState,
  SkillInfo,
} from './skill';
