/** 回合上下文装配参数与结果契约（批次 21 从 turn-context-assembly.ts 外提，守 260 行预警） */
import type { ResearchDepth } from '@wbfm/shared/constants';
import type { TurnIntent } from '@wbfm/shared/schemas';
import type { Assistant, Citation, Conversation, ToolTraceEntry } from '@wbfm/shared/types';
import type { ChatMessage, ToolDefinition, TraceHandle } from '@wbfm/ai';
import type { ServiceDeps } from '../../../services/base/deps';
import type { AttachmentService } from '../../../services/assistant/attachment-service';
import type { ConversationService } from '../../../services/assistant/conversation-service';
import type { MemoryService } from '../../../memory/memory-service';
import type { EmotionService } from '../../../emotion/index';
import type { ResolvedChatTarget } from '../model-resolver';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { SessionCapabilityView } from '../../../tools/capability-view';
import type { ToolContext, ToolMap } from '../../../tools/types';
import type { RagContext } from '../../base/types';
import type { ResolvedProjectContext } from '../project';

export interface PrepareTurnContextParams {
  deps: ServiceDeps;
  runtime: ToolRuntime;
  assistant: Assistant;
  conversations: ConversationService;
  attachments: Pick<AttachmentService, 'loadImages'>;
  memory: MemoryService;
  /** v1.6：情绪服务（读当前情绪/关系状态）；未提供时本轮不注入情绪段 */
  emotion?: EmotionService;
  conversationId: string;
  assistantMessageId: string;
  userContent: string;
  retrieved: RagContext | null;
  /** v4.8：本轮意图（由编排器规则识别，装配据此分配块配额） */
  intent: TurnIntent;
  signal?: AbortSignal;
  traceParent: TraceHandle | null;
  target: ResolvedChatTarget;
  /** v7.40：项目上下文（仅工作会话且归属项目时非空） */
  projectContext?: ResolvedProjectContext | null;
}

export interface PreparedTurnContext {
  conversation: Conversation;
  toolMap: ToolMap;
  toolDefs: ToolDefinition[];
  /** v7.36-22：与 toolMap 同源的能力视图（发现与执行共用） */
  capabilityView?: SessionCapabilityView;
  outgoing: ChatMessage[];
  toolCtx: ToolContext;
  /**
   * v1.6：本轮情绪功能是否生效（总开关 && 助手表情开关 && 情绪服务可用）。
   * 编排器据此决定回复后是否解析尾块/记录情绪；仅装配时计算一次。
   */
  emotionEnabled: boolean;
  /** v1.1：每条工具消息的入模 token 预算（context-budget 装配时下发） */
  toolMessageBudgetTokens: number;
  /** v4.11：本轮生效的检索深度（工具结果预算按档位缩放） */
  researchDepth: ResearchDepth;
  contextWindow: number;
  /** 工具调用追踪（交由工具循环 push 条目） */
  trace: ToolTraceEntry[];
  citations: Citation[];
  /** v4.20：本轮是否命中寒暄快路径（收尾据此跳过回合后记忆提取） */
  fastChitchat: boolean;
}
