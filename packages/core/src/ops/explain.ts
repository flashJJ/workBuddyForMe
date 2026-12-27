import {
  createAssistantRepository,
  createConversationRepository,
  createKnowledgeRepository,
  createProjectRepository,
} from '@wbfm/database';
import type { WbfmOpsExplainData, WbfmOpsResult } from '@wbfm/shared/ops';
import { resolveChatTarget } from '../chat/context/model-resolver';
import {
  applyProjectKnowledgeBases,
  resolveConversationChatContext,
} from '../chat/context/project/project-context';
import type { ServiceDeps } from '../services/base/deps';
import { buildRuntimeEffectiveCapability } from '../tools/capability-view/runtime-scope';

/** v7.56：按 v7.53 原因码给可操作下一步（不泄露内部实现细节） */
function nextActionFor(reasonCode: string): string {
  switch (reasonCode) {
    case 'assistant_disabled':
      return '为当前助手开启该工具/技能，或在全局默认能力集合中启用后重试';
    case 'project_excluded':
      return '检查项目能力收紧配置（projectCapabilityScopes）是否排除了该项';
    case 'knowledge_empty':
      return '为助手或项目绑定知识库，或在全局默认设置中启用已知知识库';
    case 'mcp_disconnected':
      return '在 MCP 设置中启用并连接对应服务器';
    case 'tool_unresolvable':
      return '确认工具名正确，或安装对应能力包/发布对应工作流';
    case 'global_not_enabled':
      return '在全局默认能力设置中启用对应技能/MCP 服务器/工具';
    case 'skill_missing':
      return '确认技能已安装且已启用（技能名需与已登记技能一致）';
    case 'knowledge_missing':
      return '确认绑定的知识库仍存在（已删除的知识库需重新绑定）';
    default:
      return '检查助手绑定、项目能力收紧与全局默认设置';
  }
}

function fail<T = unknown>(
  commandId: string,
  reason: string,
  nextActions: string[],
): WbfmOpsResult<T> {
  return { ok: false, commandId, reason, nextActions, card: 'explain' };
}

/** v7.56：wbfm_explain / capability.explain 实现（复用 v7.52 语境与 v7.53 有效能力视图） */
export function explainEffectiveConfig(
  deps: ServiceDeps,
  input: { conversationId?: string; projectId?: string; assistantId?: string },
): WbfmOpsResult<WbfmOpsExplainData> {
  const db = deps.db;
  const conversation = input.conversationId
    ? createConversationRepository(db).findById(input.conversationId)
    : null;
  if (input.conversationId && !conversation) {
    return fail('capability.explain', 'conversation_not_found', [
      '先确认 conversationId 正确，或调用 wbfm_explain 并传 commandId="project.list" 查看可用项目',
    ]);
  }
  const projectId = input.projectId ?? conversation?.projectId ?? null;
  const project = projectId ? createProjectRepository(db).findById(projectId) : null;
  if (input.projectId && !project) {
    return fail('capability.explain', 'project_not_found', [
      '先调用 wbfm_explain 并传 commandId="project.list" 获取可用项目 id',
    ]);
  }
  const assistants = createAssistantRepository(db);
  let assistant = input.assistantId ? assistants.findById(input.assistantId) : null;
  if (input.assistantId && !assistant) {
    return fail('capability.explain', 'assistant_not_found', [
      '先调用 wbfm_explain 并传 commandId="assistant.list" 获取可用助手 id',
    ]);
  }
  if (!assistant) {
    const list = assistants.list();
    assistant =
      (project?.defaultAssistantId ? list.find((item) => item.id === project.defaultAssistantId) : null) ??
      list.find((item) => !item.isBuiltin) ??
      list[0] ??
      null;
  }
  if (!assistant) {
    return fail('capability.explain', 'assistant_not_found', ['先创建一个助手，再调用 wbfm_explain']);
  }

  const kind: 'work' | 'pet' | 'ops' = conversation?.kind === 'pet' || conversation?.kind === 'ops'
    ? conversation.kind
    : 'work';
  const context = resolveConversationChatContext(
    deps,
    { projectId: kind === 'work' ? projectId : null, kind },
    assistant,
  );
  const effectiveAssistant = kind === 'work' ? applyProjectKnowledgeBases(assistant, context) : assistant;
  const effective = buildRuntimeEffectiveCapability(deps, effectiveAssistant, {
    session: kind === 'work' ? 'chat' : 'pet',
    conversationKind: kind === 'work' ? 'work' : 'pet',
    projectId: kind === 'work' ? projectId : null,
    effectiveKnowledgeBaseIds: context.knowledgeBaseIds,
    knowledgeBaseSources: context.knowledgeBaseSources,
  });

  const kbNames = new Map(createKnowledgeRepository(db).list().map((kb) => [kb.id, kb.name]));
  const mapItem = (item: {
    id: string;
    available: boolean;
    sources: readonly string[];
    reasonCode: string;
    reason: string;
  }) => ({
    id: item.id,
    available: item.available,
    sources: [...item.sources],
    reasonCode: item.reasonCode,
    reason: item.reason,
  });
  const blocked = [
    ...effective.knowledgeBases.items
      .filter((item) => !item.available)
      .map((item) => ({ kind: 'knowledge' as const, ...mapItem(item) })),
    ...effective.skills.items
      .filter((item) => !item.available)
      .map((item) => ({ kind: 'skill' as const, ...mapItem(item) })),
    ...effective.tools.items
      .filter((item) => !item.available)
      .map((item) => ({ kind: 'tool' as const, ...mapItem(item) })),
  ].map((item) => ({
    kind: item.kind,
    id: item.id,
    reasonCode: item.reasonCode,
    reason: item.reason,
  }));

  const overrideModelId = conversation?.modelId ?? null;
  const modelSource: 'conversation' | 'assistant' | 'system-default' = overrideModelId
    ? 'conversation'
    : assistant.modelId
      ? 'assistant'
      : 'system-default';
  let resolved = true;
  let resolvedModelId: string | null = null;
  let modelReason: string | undefined;
  try {
    const target = resolveChatTarget(deps, assistant, overrideModelId);
    resolvedModelId = target.model.id;
  } catch (error) {
    resolved = false;
    modelReason = error instanceof Error ? error.message : '模型解析失败';
  }

  const nextActions = [...new Set(blocked.map((item) => nextActionFor(item.reasonCode)))];
  if (!resolved) nextActions.push('检查供应商是否启用及模型是否存在，或在助手/会话设置中重新选择对话模型');
  if (nextActions.length === 0) {
    nextActions.push('当前没有需要修复的能力项；如需调整配置，请由用户在界面中修改（本模式只读）');
  }

  const data: WbfmOpsExplainData = {
    target: {
      conversationId: conversation?.id ?? null,
      projectId: projectId,
      projectName: project?.name ?? null,
      assistantId: assistant.id,
      assistantName: assistant.name,
      conversationKind: kind,
    },
    effective: {
      memoryEnabled: context.memoryEnabled && Boolean(assistant.memoryEnabled),
      projectContextEnabled: context.projectContextEnabled,
      knowledgeBaseIds: context.knowledgeBaseIds,
      knowledgeBases: effective.knowledgeBases.items.map((item) => ({
        ...mapItem(item),
        name: kbNames.get(item.id) ?? item.id,
      })),
      skills: effective.skills.items.map(mapItem),
      tools: effective.tools.items.map(mapItem),
      derivedTools: [...effective.tools.derived],
      model: {
        modelId: overrideModelId ?? assistant.modelId ?? null,
        resolvedModelId,
        source: modelSource,
        resolved,
        ...(modelReason ? { reason: modelReason } : {}),
      },
    },
    blocked,
    nextActions,
  };
  return { ok: true, commandId: 'capability.explain', data, card: 'explain' };
}
