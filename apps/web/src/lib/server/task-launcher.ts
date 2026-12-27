import { ApiError } from '@wbfm/shared/errors';
import { resolveClampedBudget } from '@wbfm/shared/constants';
import { createKnowledgeRepository } from '@wbfm/database';
import { createLlmPlanner, type TaskPlanner } from '@wbfm/core/agent';
import { buildTaskContextBlock } from '@wbfm/core/agents';
import { buildSceneSnapshot, estimateTokens, recordSceneSnapshot } from '@wbfm/core/context';
import {
  applyProjectKnowledgeBases,
  buildProjectPromptBlock,
  resolveChatTarget,
  resolveConversationChatContext,
} from '@wbfm/core/chat';
import { createScopedKnowledgeRetriever } from '@wbfm/core/retrieval';
import {
  assistantCapabilityOf,
  buildRuntimeEffectiveCapability,
  compileSessionCapabilityView,
  type SessionCapabilityView,
  type ToolContext,
} from '@wbfm/core/tools';
import type { EffectiveCapabilityView } from '@wbfm/shared/capability-scope';
import type { ServiceDeps } from '@wbfm/core/services';
import type { ServiceContainer } from './container-types';
import type { SceneContextSnapshotPayload, TaskRunView } from '@wbfm/shared/schemas';

/**
 * v0.7 M3-4b 任务启动辅助：
 * 从已落库的 queued 运行记录解析（conversation → assistant → 模型 → 视觉能力），
 * 组装 TaskStartParams 子集（planner / allowedTools / visionCapable）。
 *
 * 设计动机：planner 与 visionCapable 都依赖运行时解析的对话模型，无法在 createRun 时确定；
 * 抽到此处复用，避免 /events 路由与未来调度入口重复实现。
 */

export interface TaskLaunchArtifacts {
  planner: TaskPlanner;
  allowedTools: string[];
  visionCapable: boolean;
  /** v4.9：启动时一次性装配的会话上下文（无会话/装配失败时省略） */
  contextBlock?: string;
  /** v7.36-22：启动时冻结的任务能力视图（允许工具集 + 来源指纹；仅运行审计/内部快照） */
  capabilityView: SessionCapabilityView;
  /** v7.54：有效知识库（工作并集：项目优先 → 助手 → 全局默认，已过滤缺失） */
  knowledgeBaseIds: string[];
  /** v7.54：有效知识库名称（决策提示展示已授权库） */
  knowledgeBaseNames?: string[];
  /** v7.54：固定绑定有效知识库的检索回调（任务侧 knowledge_search 不再空转） */
  retrieve: ToolContext['retrieve'];
}

/** v7.36-22：任务能力视图编译（助手白名单 ∪ 内置桌面能力，去重保序；指纹不含提示词/参数） */
export function compileTaskCapabilityView(
  assistant: Parameters<typeof assistantCapabilityOf>[0],
  permissionMode?: string | null,
  effectiveCapability?: EffectiveCapabilityView | null,
): SessionCapabilityView {
  return compileSessionCapabilityView({
    session: 'task',
    assistant: assistantCapabilityOf(assistant),
    permissionMode: permissionMode ?? null,
    ...(effectiveCapability ? { effectiveCapability } : {}),
  });
}

/** v4.9：任务决策器快照节流——首条必写，之后仅在发生截断时补写 */
export function createTaskSnapshotWriter(
  record: (payload: SceneContextSnapshotPayload) => void,
): (stats: SceneContextSnapshotPayload) => void {
  let emitted = false;
  let wasTruncated = false;
  return (stats) => {
    if (!emitted || (stats.truncated && !wasTruncated)) record(stats);
    emitted = true;
    wasTruncated = stats.truncated;
  };
}

/** 由 run 反查会话/助手/模型，构造 planner + 工具白名单 + 视觉能力 + 会话上下文 */
export async function resolveTaskLaunchArtifacts(
  services: ServiceContainer,
  run: TaskRunView,
): Promise<TaskLaunchArtifacts> {
  const conversation = services.conversations.get(run.conversationId);
  const assistant = services.assistants.get(conversation.assistantId);
  // v7.54：任务按工作语境解析有效语境（全局默认 ∪ 助手 ∪ 项目，过滤缺失；不因会话 kind=pet 缩窄）
  const context = resolveConversationChatContext(
    services,
    { projectId: conversation.projectId ?? null, kind: 'work' },
    assistant,
  );
  const effectiveAssistant = applyProjectKnowledgeBases(assistant, context);
  // v7.54：模型与聊天同链（会话覆盖 → 助手 → 系统默认 → 首个可用 chat 模型）
  const target = resolveChatTarget(
    { db: services.db, cipher: services.cipher },
    assistant,
    conversation.modelId ?? null,
  );
  const visionCapable = target.model.capabilities.includes('vision');
  if (!visionCapable) {
    throw ApiError.validation(
      '当前助手绑定的模型不具备视觉能力，无法运行桌面任务（请改用 qwen2.5vl 等视觉模型）',
    );
  }
  // v7.36-22：助手已启用工具 + 内置桌面能力由能力视图统一编译（去重保序，输出同基线）
  // v7.53：能力来源经运行时有效能力视图解析（全局默认/助手三态/项目收紧/MCP 可用性同源）
  // v7.54：传入任务有效知识库（含来源），knowledge_search 派生与任务实际检索库集合同源
  const effectiveCapability = buildRuntimeEffectiveCapability(
    { db: services.db, skills: services.skills, mcp: services.mcp },
    effectiveAssistant,
    {
      session: 'task',
      projectId: conversation.projectId ?? null,
      effectiveKnowledgeBaseIds: context.knowledgeBaseIds,
      knowledgeBaseSources: context.knowledgeBaseSources,
    },
  );
  // 能力快照以会话覆盖后的生效模型编译（与顶栏/聊天解析同源，指纹反映真实运行模型）
  const capabilityView = compileTaskCapabilityView(
    { ...effectiveAssistant, modelId: conversation.modelId ?? effectiveAssistant.modelId ?? null },
    run.permissionMode,
    effectiveCapability,
  );
  // v4.9：快照/上下文装配只需要最小依赖子集，避免把整个容器当 ServiceDeps 传递
  const taskDeps: ServiceDeps = {
    db: services.db,
    cipher: services.cipher,
    events: services.sessionLog,
    workPlans: services.workPlans,
  };
  // 首条决策写快照；之后仅在发生截断时补写，控制任务事件量
  const onContextStats = createTaskSnapshotWriter((payload) =>
    recordSceneSnapshot(taskDeps, { scope: 'task', scopeId: run.id, payload }),
  );
  const planner = createLlmPlanner(target, {
    scene: 'task_step',
    onContextStats,
  });
  // v7.54：项目约定/工作目录（仅路径参考，不授予权限）作为背景注入任务上下文
  const projectBlock = buildProjectPromptBlock(context);
  const contextBlock = await buildTaskContextBlock(taskDeps, {
    conversationId: run.conversationId,
    goal: run.goal,
    assistantId: conversation.assistantId,
    memoryEnabled: effectiveAssistant.memoryEnabled,
    contextWindow: target.model.contextWindow,
    ...(projectBlock ? { projectBlock } : {}),
  }).catch(() => null);
  if (contextBlock) {
    recordSceneSnapshot(taskDeps, {
      scope: 'task',
      scopeId: run.id,
      payload: buildSceneSnapshot({
        scene: 'task_start',
        contextWindow: target.model.contextWindow,
        promptTokens: estimateTokens(contextBlock),
        budgetTokens: resolveClampedBudget(target.model.contextWindow, 'contextBlock'),
      }),
    });
  }
  const knowledgeBases = createKnowledgeRepository(services.db);
  const knowledgeBaseNames = context.knowledgeBaseIds
    .map((id) => knowledgeBases.findById(id)?.name ?? '')
    .filter((name): name is string => Boolean(name));
  const retrieve = createScopedKnowledgeRetriever(
    { db: services.db, cipher: services.cipher },
    context.knowledgeBaseIds,
  );
  return {
    planner,
    allowedTools: capabilityView.allowedTools,
    visionCapable,
    ...(contextBlock ? { contextBlock } : {}),
    capabilityView,
    knowledgeBaseIds: context.knowledgeBaseIds,
    ...(knowledgeBaseNames.length > 0 ? { knowledgeBaseNames } : {}),
    retrieve,
  };
}
