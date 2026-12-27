import { createConversationRepository } from '@wbfm/database';
import type { AgentRunView, SceneContextSnapshotPayload } from '@wbfm/shared/schemas';
import type { Assistant } from '@wbfm/shared/types';
import { createLlmPlanner } from '@wbfm/core/agent';
import {
  applyProjectKnowledgeBases,
  buildProjectPromptBlock,
  resolveChatTargetForModelId,
  resolveConversationChatContext,
  type ResolvedProjectContext,
} from '@wbfm/core/chat';
import {
  buildTaskContextBlock,
  createExecutorAdapter,
  createLlmPlannerClient,
  createLlmReviewerClient,
  DESKTOP_BUILTIN_TOOLS,
  targetHasVision,
  type AgentClients,
  type AgentClientsProvider,
  type AgentPlanContextResolver,
  type AgentRoleKey,
  type AgentTaskContextResolver,
} from '@wbfm/core/agents';
import {
  assistantCapabilityOf,
  buildRuntimeEffectiveCapability,
  compileSessionCapabilityView,
  type SessionCapabilityView,
  type ToolRuntime,
} from '@wbfm/core/tools';
import type { AssistantsService, KnowledgeService, ServiceDeps } from '@wbfm/core/services';

/**
 * v1.4 协作角色生产通道装配（web 容器使用）：
 * - 三角色模型回落顺序：节点覆盖（Flow agent）→ 助手角色覆盖 → 助手通用 → 系统默认；
 * - Planner/Reviewer 走 M1 纯协议 LLM 客户端；
 * - Executor 走 task-loop 适配器（screen/tool 模式由子任务单声明，视觉仅 screen 门控）；
 * - 无助手的 Flow 节点（assistantId 为空）仅用节点显式模型/知识库与系统默认。
 */
export interface AgentClientsFactoryDeps {
  deps: ServiceDeps;
  runtime: ToolRuntime;
  assistants: AssistantsService;
  knowledgeBases: KnowledgeService;
}

const DESKTOP_TOOL_SET: ReadonlySet<string> = new Set(DESKTOP_BUILTIN_TOOLS);
const ROLE_KEYS = ['planner', 'executor', 'reviewer'] as const;
const ROLE_FIELD: Record<AgentRoleKey, 'plannerModelId' | 'executorModelId' | 'reviewerModelId'> = {
  planner: 'plannerModelId',
  executor: 'executorModelId',
  reviewer: 'reviewerModelId',
};

/** enabledTools → planner 可见工具域（knowledge/desktop/mcp:<服务器>/具体限定名） */
function deriveToolScopes(enabledTools: readonly string[]): string[] {
  const scopes = new Set<string>();
  for (const tool of enabledTools) {
    if (tool === 'knowledge_search') {
      scopes.add('knowledge');
    } else if (DESKTOP_TOOL_SET.has(tool)) {
      scopes.add('desktop');
    } else if (tool.startsWith('mcp:')) {
      scopes.add(tool.split(':').slice(0, 2).join(':'));
    } else {
      scopes.add(tool); // flow:<id> 等具体限定名原样透传
    }
  }
  return [...scopes];
}

/** v7.54：协作/工作流运行语境统一解析（工作口径并集；节点覆盖优先；有效能力派生工具域） */
export interface CollabRunContext {
  projectId: string | null;
  context: ResolvedProjectContext;
  /** 节点显式覆盖非空时整组替换，否则继承工作并集 */
  knowledgeBaseIds: string[];
  /** 规划器可用工具域（由 v7.53 有效能力视图 tools.available 派生） */
  availableToolScopes: string[];
  knowledgeBaseHints: Array<{ id: string; name: string }>;
}

function resolveRunWorkContext(
  factory: AgentClientsFactoryDeps,
  run: AgentRunView,
  assistant: Assistant | null,
): { projectId: string | null; context: ResolvedProjectContext } {
  const conversation = run.conversationId
    ? createConversationRepository(factory.deps.db).findById(run.conversationId)
    : null;
  const projectId = conversation?.projectId ?? null;
  const context = resolveConversationChatContext(
    factory.deps,
    { projectId, kind: 'work' },
    assistant ?? { knowledgeBaseIds: [] },
  );
  return { projectId, context };
}

export function resolveCollabRunContext(
  factory: AgentClientsFactoryDeps,
  run: AgentRunView,
  overrides?: { knowledgeBaseIds?: string[] | null },
): CollabRunContext {
  const assistant = run.assistantId ? factory.assistants.get(run.assistantId) : null;
  const { projectId, context } = resolveRunWorkContext(factory, run, assistant);
  const override = overrides?.knowledgeBaseIds;
  const knowledgeBaseIds = override && override.length > 0 ? override : context.knowledgeBaseIds;
  const effectiveAssistant = assistant ? applyProjectKnowledgeBases(assistant, context) : null;
  const effective = buildRuntimeEffectiveCapability(
    factory.deps,
    effectiveAssistant ?? { knowledgeBaseIds: [] },
    {
      session: 'collab',
      projectId,
      effectiveKnowledgeBaseIds: knowledgeBaseIds,
      knowledgeBaseSources: context.knowledgeBaseSources,
    },
  );
  return {
    projectId,
    context,
    knowledgeBaseIds,
    availableToolScopes: deriveToolScopes(effective.tools.available),
    knowledgeBaseHints: knowledgeBaseIds.map((id) => ({
      id,
      name: factory.knowledgeBases.get(id)?.name ?? '已绑定知识库',
    })),
  };
}

/** 规划上下文：工具域 + 绑定知识库名提示（planner 回填 knowledgeBaseId 用） */
export function createAgentPlanContextResolver(
  factory: AgentClientsFactoryDeps,
): AgentPlanContextResolver {
  return (run: AgentRunView) => {
    const resolved = resolveCollabRunContext(factory, run);
    return {
      availableToolScopes: resolved.availableToolScopes,
      knowledgeBaseHints: resolved.knowledgeBaseHints,
    };
  };
}

/** v7.54：协作父能力快照（effectiveAssistant + 有效库 + v7.53 有效能力视图同源） */
export function buildCollabParentCapability(
  factory: AgentClientsFactoryDeps,
  assistant: Assistant,
  resolved: CollabRunContext,
): SessionCapabilityView {
  const effectiveAssistant = applyProjectKnowledgeBases(assistant, resolved.context);
  return compileSessionCapabilityView({
    session: 'task',
    assistant: assistantCapabilityOf(effectiveAssistant),
    effectiveCapability: buildRuntimeEffectiveCapability(factory.deps, effectiveAssistant, {
      session: 'task',
      projectId: resolved.projectId,
      effectiveKnowledgeBaseIds: resolved.knowledgeBaseIds,
      knowledgeBaseSources: resolved.context.knowledgeBaseSources,
    }),
  });
}

/** v4.7：任务上下文（会话近期对话/摘要/事实/记忆/计划）装配，随 run 一次性计算 */
export function createAgentTaskContextResolver(
  factory: AgentClientsFactoryDeps,
): AgentTaskContextResolver {
  return (run) => {
    const assistant = run.assistantId ? factory.assistants.get(run.assistantId) : null;
    // v7.54：协作任务上下文携带项目约定块（与任务口径一致；Flow 无会话不注入）
    const { context } = resolveRunWorkContext(factory, run, assistant);
    const projectBlock = run.conversationId ? buildProjectPromptBlock(context) : null;
    // v4.9：上下文块同时供 Planner/Executor 使用，按三角色模型窗口的最小值装配，
    // 避免 Planner 绑定更小窗口模型时被执行模型的预算顶穿。
    const windows = ROLE_KEYS.map((role) => {
      try {
        return resolveChatTargetForModelId(
          factory.deps,
          assistant?.[ROLE_FIELD[role]] ?? assistant?.modelId ?? null,
        ).model.contextWindow;
      } catch {
        return null;
      }
    }).filter((value): value is number => typeof value === 'number' && value > 0);
    const contextWindow = windows.length > 0 ? Math.min(...windows) : null;
    return buildTaskContextBlock(factory.deps, {
      conversationId: run.conversationId,
      goal: run.goal,
      assistantId: run.assistantId,
      memoryEnabled: assistant?.memoryEnabled ?? false,
      contextWindow,
      ...(projectBlock ? { projectBlock } : {}),
    });
  };
}

export function createAgentClientsProvider(factory: AgentClientsFactoryDeps): AgentClientsProvider {
  return ({ run, overrides }) => {
    const assistant: Assistant | null = run.assistantId ? factory.assistants.get(run.assistantId) : null;
    const { db, cipher } = factory.deps;
    const resolveTarget = (role: (typeof ROLE_KEYS)[number]) =>
      resolveChatTargetForModelId(
        { db, cipher },
        overrides?.roleModelIds?.[role] ?? assistant?.[ROLE_FIELD[role]] ?? assistant?.modelId ?? null,
      );

    // v7.54：节点显式多库优先，未配置（空数组）回落工作并集（全局默认 ∪ 助手 ∪ 项目）
    const resolved = resolveCollabRunContext(factory, run, overrides);
    const knowledgeBaseIds = resolved.knowledgeBaseIds;
    const executorTarget = resolveTarget('executor');
    // v7.36-22/v7.53/v7.54：父快照 = effectiveAssistant + 运行库集合 + 有效能力视图（子任务不得超出）
    const parentCapability = assistant
      ? buildCollabParentCapability(factory, assistant, resolved)
      : null;

    const executor = createExecutorAdapter({
      deps: factory.deps,
      runtime: factory.runtime,
      run,
      assistantKnowledgeBaseIds: knowledgeBaseIds,
      ...(overrides?.toolGate ? { toolGate: overrides.toolGate } : {}),
      ...(parentCapability ? { parentCapability } : {}),
      resolvePlanner: () => {
        // 用量对象由 planner onUsage 就地累计，适配器在本轮结束时读账
        const usage = { promptTokens: 0, completionTokens: 0 };
        let contextStats: SceneContextSnapshotPayload | null = null;
        const planner = createLlmPlanner(executorTarget, {
          scene: 'collab_exec',
          onUsage: (u) => {
            usage.promptTokens = u.promptTokens;
            usage.completionTokens = u.completionTokens;
          },
          onContextStats: (stats) => {
            // 只保留最坏一次，避免把逐步变大的提示词都写成事件
            if (!contextStats || stats.promptTokens > contextStats.promptTokens) {
              contextStats = stats;
            }
          },
        });
        return {
          planner,
          usage,
          visionCapable: targetHasVision(executorTarget),
          get contextStats() {
            return contextStats;
          },
        };
      },
    });

    return {
      planner: createLlmPlannerClient(resolveTarget('planner')),
      executor,
      reviewer: createLlmReviewerClient(resolveTarget('reviewer')),
    } satisfies AgentClients;
  };
}
