/**
 * v7.52：有效语境与能力作用域唯一纯解析入口（shared：core 运行时与 Web 展示共用）。
 *
 * 规则：
 * - 上下文型（知识库 / 项目约定）默认并集：项目绑定 → 助手（selected）→ 全局默认，去重并过滤缺失；
 * - 助手知识库三态：inherit（跟随全局默认，空数组兼容映射）、selected（自身列表 + 全局默认）、
 *   none（显式关闭助手/全局层；项目层仍可追加，保留 v7.40 项目 ∪ 空助手语义）；
 * - 项目层空数组 = none（不追加）；项目隔离/交集模式留待后续显式开关；
 * - 私聊（pet）为窄语境：零知识库、零记忆、零项目上下文，仅宠物工具；
 * - 输出作用域模式、来源标记与会话类型开关，拒绝再用空数组表达多种语义。
 */
import { PROJECT_INSTRUCTIONS_MAX } from '../schemas/chat/project';
import type { Assistant } from '../types/domain';
import type { Project } from '../types/projects';

/** 能力/语境作用域三态：继承全局默认 / 显式选择 / 显式关闭 */
export type KnowledgeScopeMode = 'inherit' | 'selected' | 'none';

/** 有效知识库来源（更具体作用域优先：project > assistant > global） */
export type KnowledgeBaseSource = 'global' | 'assistant' | 'project';

export type ConversationContextKind = 'work' | 'pet';

export interface EffectiveChatContext {
  /** 有效知识库 ID（项目优先 → 助手/全局默认，去重并过滤缺失；私聊为空） */
  knowledgeBaseIds: string[];
  /** 每个有效知识库 ID 的来源 */
  knowledgeBaseSources: Record<string, KnowledgeBaseSource>;
  /** 已截断项目约定（≤PROJECT_INSTRUCTIONS_MAX；私聊/未分组为空串） */
  instructions: string;
  /** 项目工作目录（仅路径参考；不授予文件访问权限） */
  workingDirectory: string | null;
  projectName: string | null;
  /** 会话类型语境开关：私聊全部关闭，工作会话按上下文类型启用 */
  knowledgeEnabled: boolean;
  memoryEnabled: boolean;
  projectContextEnabled: boolean;
  petToolsOnly: boolean;
  /** 助手层知识库作用域模式（空数组兼容映射为 inherit） */
  assistantKnowledgeScope: KnowledgeScopeMode;
  /** 项目层知识库作用域模式（空数组映射为 none） */
  projectKnowledgeScope: KnowledgeScopeMode;
}

export interface ResolveEffectiveChatContextInput {
  conversationKind?: ConversationContextKind | null;
  assistant: Pick<Assistant, 'knowledgeBaseIds'> & { retrieveAlways?: boolean };
  project?: Pick<Project, 'name' | 'instructions' | 'knowledgeBaseIds' | 'workingDirectory'> | null;
  /** 全局默认知识库（settings KV；缺省空集合） */
  globalDefaultKnowledgeBaseIds?: readonly string[] | null;
  /** 显式助手知识库作用域模式；缺省按数组兼容映射 */
  assistantKnowledgeScope?: KnowledgeScopeMode;
  /** 显式项目知识库作用域模式（项目隔离模式预留，本版默认附加并集） */
  projectKnowledgeScope?: KnowledgeScopeMode;
  /** 现有知识库 ID 集合；提供时过滤悬空引用 */
  existingKnowledgeBaseIds?: ReadonlySet<string>;
}

/**
 * 归一化作用域模式：显式模式优先；非空列表 → selected；空列表 → emptyMode。
 * 助手层 emptyMode=inherit（继承全局默认）；项目层 emptyMode=none（不追加）。
 */
export function resolveKnowledgeScopeMode(
  knowledgeBaseIds: readonly string[] | null | undefined,
  explicit?: KnowledgeScopeMode,
  emptyMode: KnowledgeScopeMode = 'none',
): KnowledgeScopeMode {
  if (explicit) return explicit;
  return knowledgeBaseIds && knowledgeBaseIds.length > 0 ? 'selected' : emptyMode;
}

/** v7.40 D-7 / v7.52：有效语境纯函数（不改入参、不读库） */
export function resolveEffectiveChatContext(
  input: ResolveEffectiveChatContextInput,
): EffectiveChatContext {
  if (input.conversationKind === 'pet') {
    return {
      knowledgeBaseIds: [],
      knowledgeBaseSources: {},
      instructions: '',
      workingDirectory: null,
      projectName: null,
      knowledgeEnabled: false,
      memoryEnabled: false,
      projectContextEnabled: false,
      petToolsOnly: true,
      assistantKnowledgeScope: 'none',
      projectKnowledgeScope: 'none',
    };
  }
  const project = input.project ?? null;
  const assistantIds = input.assistant.knowledgeBaseIds ?? [];
  const projectIds = project?.knowledgeBaseIds ?? [];
  const assistantKnowledgeScope = resolveKnowledgeScopeMode(
    assistantIds,
    input.assistantKnowledgeScope,
    'inherit',
  );
  const projectKnowledgeScope = resolveKnowledgeScopeMode(
    projectIds,
    input.projectKnowledgeScope,
    'none',
  );
  const ids: string[] = [];
  const sources: Record<string, KnowledgeBaseSource> = {};
  const push = (list: readonly string[], source: KnowledgeBaseSource): void => {
    for (const raw of list) {
      const id = typeof raw === 'string' ? raw.trim() : '';
      if (!id || id in sources) continue;
      if (input.existingKnowledgeBaseIds && !input.existingKnowledgeBaseIds.has(id)) continue;
      sources[id] = source;
      ids.push(id);
    }
  };
  // 项目优先排序（v7.40 冻结语义）
  if (project && projectKnowledgeScope !== 'none') push(projectIds, 'project');
  if (assistantKnowledgeScope !== 'none') {
    if (assistantKnowledgeScope === 'selected') push(assistantIds, 'assistant');
    push(input.globalDefaultKnowledgeBaseIds ?? [], 'global');
  }
  return {
    knowledgeBaseIds: ids,
    knowledgeBaseSources: sources,
    instructions: (project?.instructions ?? '').trim().slice(0, PROJECT_INSTRUCTIONS_MAX),
    workingDirectory: project?.workingDirectory?.trim() || null,
    projectName: project?.name?.trim() || null,
    knowledgeEnabled: true,
    memoryEnabled: true,
    projectContextEnabled: Boolean(project),
    petToolsOnly: false,
    assistantKnowledgeScope,
    projectKnowledgeScope,
  };
}

/** v7.52：新对话默认助手（core 与 Web 共用的唯一实现） */
export function resolveProjectDefaultAssistantId(input: {
  project?: Pick<Project, 'defaultAssistantId'> | null;
  assistantExists: (id: string) => boolean;
  fallbackAssistantId: string;
}): string {
  const preferred = input.project?.defaultAssistantId;
  return preferred && input.assistantExists(preferred) ? preferred : input.fallbackAssistantId;
}
