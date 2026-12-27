import type { Tool, ToolMap } from '../types';
import type { EffectiveCapabilityView } from '@wbfm/shared/capability-scope';
import {
  assistantCapabilityOf,
  compileSessionCapabilityView,
  emptySessionCapabilityView,
  type SessionCapabilityView,
} from './index';

/** 按能力视图 allowedTools 顺序把允许工具落成运行时映射（发现与执行同源） */
export function buildToolMapFromView(
  view: SessionCapabilityView,
  resolve: (name: string) => Tool | null,
): ToolMap {
  const map = new Map<string, Tool>();
  for (const name of view.allowedTools) {
    const tool = resolve(name);
    if (tool) map.set(name, tool);
  }
  return map;
}

/** 聊天工具解析：运行时 resolveTool 优先，其后是未入全局表的工作区/流程/Ops 工具 */
export function createChatToolResolver(params: {
  runtimeResolve: (name: string) => { tool: Tool } | null;
  memoryTools: readonly Tool[];
  flowTools: readonly Tool[];
  /** v7.56：桌宠指挥模式稳定工具面（仅 ops 会话传入） */
  opsTools?: readonly Tool[];
}): (name: string) => Tool | null {
  return (name) => {
    const builtin = params.runtimeResolve(name);
    if (builtin) return builtin.tool;
    return (
      params.memoryTools.find((tool) => tool.name === name) ??
      params.flowTools.find((tool) => tool.name === name) ??
      params.opsTools?.find((tool) => tool.name === name) ??
      null
    );
  };
}

export interface ChatRuntimeToolInputs {
  assistant: {
    id?: string | null;
    enabledTools?: readonly string[] | null;
    memoryEnabled?: boolean | null;
    knowledgeBaseIds?: readonly string[] | null;
    skillNames?: readonly string[] | null;
    modelId?: string | null;
    fallbackModelId?: string | null;
    fallbackModelIds?: readonly string[] | null;
  };
  supportsTools: boolean;
  includeFlows: boolean;
  flowTools: readonly Tool[];
  memoryTools: readonly Tool[];
  memoryWorkspace: boolean;
  pet: boolean;
  /** v7.56：桌宠指挥模式（窄工具面） */
  ops?: boolean;
  /** v7.56：ops 会话下可解析的稳定工具集合 */
  opsTools?: readonly Tool[];
  permissionMode: string | null;
  resolveRuntimeTool: (name: string) => { tool: Tool } | null;
  /** v7.53：运行时有效能力视图（全局默认/技能/MCP/项目收紧/知识派生同源） */
  effectiveCapability?: EffectiveCapabilityView | null;
}

/** v7.36-22：单聊能力视图 + 工具映射一次编译（模型不支持工具时返回空视图与空映射） */
export function buildChatRuntimeTools(input: ChatRuntimeToolInputs): {
  view: SessionCapabilityView;
  map: ToolMap;
} {
  const view = compileSessionCapabilityView({
    session: 'chat',
    assistant: assistantCapabilityOf(input.assistant),
    includeFlows: input.includeFlows,
    runtime: {
      flowTools: input.flowTools.map((tool) => tool.name),
      memoryWorkspace: input.memoryWorkspace,
      pet: input.pet,
      ...(input.ops ? { ops: true } : {}),
    },
    permissionMode: input.permissionMode,
    supportsTools: input.supportsTools,
    isResolvable: (name) => input.resolveRuntimeTool(name) !== null,
    ...(input.effectiveCapability ? { effectiveCapability: input.effectiveCapability } : {}),
  });
  if (!input.supportsTools) return { view, map: new Map() };
  const resolve = createChatToolResolver({
    runtimeResolve: input.resolveRuntimeTool,
    memoryTools: input.memoryTools,
    flowTools: input.flowTools,
    ...(input.opsTools ? { opsTools: input.opsTools } : {}),
  });
  return { view, map: buildToolMapFromView(view, resolve) };
}
