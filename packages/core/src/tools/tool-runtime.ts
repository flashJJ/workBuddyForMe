import type { Assistant } from '@wbfm/shared/types';
import { parseFlowToolName, type ToolDescriptor } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../services/base/deps';
import { createRetrievalService, DEFAULT_RETRIEVAL_TOP_K } from '../retrieval/retrieval-service';
import { createMcpTool } from '../mcp/mcp-tool';
import type { Tool, ToolContext, ToolMap } from './types';
import { localSearchEndpointOf } from './web/local-search';
import { createTurnArtifactWriter } from './artifact/turn-artifact-writer';
import { describeMcpTool, describeTool } from './descriptor';
import { memoryTools, createMemoryWorkspaceBridge } from './memory';
import { createMemoryWorkspaceService, isMemoryWorkspaceEnabled } from '../workspace/memory';
import { createStoryRecallContext } from './story-line/story-recall-runtime';
import type { SessionCapabilityView } from './capability-view';
import { buildChatRuntimeTools } from './capability-view/tool-map';
import { buildRuntimeEffectiveCapability } from './capability-view/runtime-scope';
import { createReadOnlyToolBinder } from './capability-view/readonly-binding';
import { ALL_TOOLS } from './catalog';
import { WBFM_OPS_TOOL_LIST } from '../ops/tools';
import { createOpsToolBridge } from '../ops/execute';

/** v7.53：能力视图编译选项（项目收紧与会话类型语境）；v7.56 增加 ops 指挥模式 */
export interface BuildToolsViewOptions {
  includeFlows?: boolean;
  projectId?: string | null;
  conversationKind?: 'work' | 'pet' | 'ops' | null;
}
export {
  computerChannel,
  computerObservationProvider,
  computerBrowserObservationProvider,
} from './catalog';
export interface ResolvedTool {
  tool: Tool;
  /** 来源标识：'builtin' | 'mcp:<serverName>' */
  source: string;
}

/** v7.36-22：能力视图与按视图落成的工具映射（发现与执行共用同一结果） */
export interface BuiltTools {
  view: SessionCapabilityView;
  map: ToolMap;
}

/** v0.6 M4：调试台展示的工具元数据（v4.3 M5 统一为 ToolDescriptor） */
export interface ToolRuntime {
  /** 按助手白名单构造可用工具映射；模型不支持工具时返回空映射 */
  buildTools(
    assistant: Assistant,
    supportsTools: boolean,
    options?: { includeFlows?: boolean },
  ): ToolMap;
  /** v7.36-22：同时返回能力视图与工具映射（同源校验用） */
  buildToolsView(
    assistant: Assistant,
    supportsTools: boolean,
    options?: BuildToolsViewOptions,
  ): BuiltTools;
  /** 构造工具执行上下文（绑定库与检索回调） */
  createContext(
    assistant: Assistant,
    signal?: AbortSignal,
    opts?: {
      visionCapable?: boolean;
      conversationId?: string;
      webFetchMaxBytes?: number;
      /** v4.11：首块正文长度（检索深度档位） */
      webFetchFirstChunkChars?: number;
      /** v7.56：桌宠指挥模式（显式授权窄工具会话；仅此时注入 ops 工具桥） */
      opsMode?: boolean;
    },
  ): ToolContext;
  /** v0.6 M4：解析工具名 → { tool, source }；内置查表，MCP 走注册表 */
  resolveTool(name: string): ResolvedTool | null;
  /** v0.6 M4：聚合全部可调试工具（内置 + MCP + 已发布流程），调试台用 */
  listDebugTools(): ToolDescriptor[];
  /** v0.6 M4：调试台用空 retrieve 上下文（不绑知识库） */
  createDebugToolContext(signal?: AbortSignal): ToolContext;
}

/**
 * 工具运行时：把 core 检索能力注入只读工具。
 * 工具不直接访问数据库，所有数据面操作经 ToolContext 回调，便于测试替换。
 */
export function createToolRuntime(deps: ServiceDeps): ToolRuntime {
  const retrieval = createRetrievalService(deps);
  const workspace = createMemoryWorkspaceService(deps);

  /** 解析白名单项：内置查表，MCP 限定名走注册表，flow 限定名走工作流解析器 */
  function resolveTool(name: string): ResolvedTool | null {
    const builtin = ALL_TOOLS[name];
    if (builtin) return { tool: builtin, source: 'builtin' };
    const flowRef = parseFlowToolName(name);
    if (flowRef) {
      const flowTool = deps.flowToolResolver?.(flowRef.workflowId) ?? null;
      if (flowTool) return { tool: flowTool, source: 'flow' };
      return null;
    }
    const registry = deps.mcp;
    if (!registry) return null;
    const info = registry.getTools().find((tool) => tool.qualifiedName === name);
    if (!info) return null;
    return { tool: createMcpTool(info, registry), source: `mcp:${info.serverName}` };
  }

  /** v7.36-22：单聊能力视图编译（下一轮实时重新编译；展示层字段不进入计算） */
  function buildToolsView(
    assistant: Assistant,
    supportsTools: boolean,
    options?: BuildToolsViewOptions,
  ): BuiltTools {
    const policy = deps.agentPolicy?.();
    // v7.56：ops 与 pet 同为窄语境（零知识库/零项目/零记忆），有效能力视图按 pet 语境解析
    const opsMode = options?.conversationKind === 'ops', petMode = options?.conversationKind === 'pet', narrow = opsMode || petMode;
    const effectiveCapability = buildRuntimeEffectiveCapability(deps, assistant, {
      projectId: narrow ? null : (options?.projectId ?? null),
      conversationKind: narrow ? 'pet' : 'work',
      session: petMode ? 'pet' : 'chat',
      supportsTools,
      policyLimitedTools: policy?.tools.deny ?? [],
      canResolveTool: (name) => resolveTool(name) !== null,
    });
    return buildChatRuntimeTools({
      assistant,
      supportsTools,
      includeFlows: !opsMode && options?.includeFlows !== false,
      flowTools: deps.flowToolLister?.() ?? [],
      memoryTools,
      memoryWorkspace: isMemoryWorkspaceEnabled(deps),
      pet: Boolean(deps.pet),
      ...(opsMode ? { ops: true, opsTools: WBFM_OPS_TOOL_LIST } : {}),
      permissionMode: policy?.defaultMode ?? null,
      resolveRuntimeTool: resolveTool,
      effectiveCapability,
    });
  }

  return {
    resolveTool,
    buildToolsView,

    listDebugTools() {
      const list: ToolDescriptor[] = [];
      for (const tool of Object.values(ALL_TOOLS)) {
        list.push(describeTool(tool));
      }
      // MCP 工具（仅已连接服务器的）
      const mcpRegistry = deps.mcp;
      if (mcpRegistry) {
        for (const info of mcpRegistry.getTools()) list.push(describeMcpTool(info));
      }
      // 已发布流程作为工具注入（与 buildTools 的 flowToolLister 同源）
      for (const tool of deps.flowToolLister?.() ?? []) {
        list.push(describeTool(tool, 'flow'));
      }
      return list;
    },

    createDebugToolContext(signal) {
      // 调试台不绑知识库；knowledge_search 调用时 retrieve 返回空
      // visionCapable 固定 false：调试台仅验证通道连通性，截图以文本元数据返回
      return {
        signal,
        knowledgeBaseIds: [],
        visionCapable: false,
        retrieve: async () => [],
        // v6.3 M3：调试台也能试跑桌宠工具（独立配额）
        ...(deps.pet ? { pet: { ...deps.pet, budget: { calls: 0, sequences: 0 } } } : {}),
      };
    },

    buildTools(assistant, supportsTools, options) {
      return buildToolsView(assistant, supportsTools, options).map;
    },

    createContext(assistant, signal, opts) {
      const conversationId = opts?.conversationId;
      const catalog = deps.capabilityCatalog;
      // v2.17 M4：安装后只把只读工具追加进白名单；v7.36-22 起走能力契约并写审计。
      // 白名单落库后，下一轮 buildTools 重新编译即生效；同一轮多次安装共享可变快照。
      const enabledTools = new Set(assistant.enabledTools);
      const artifactWriter = createTurnArtifactWriter(deps);
      const bindReadOnlyTools = deps.bindAssistantTools
        ? createReadOnlyToolBinder({
            assistant,
            enabledTools,
            resolveTool,
            bind: deps.bindAssistantTools,
            auditBound: ({ assistantId, added }) => {
              deps.audit?.safeAppend({
                kind: 'capability_bound',
                actor: 'agent',
                tool: added.join(','),
                decision: 'allow',
                outcome: `assistant:${assistantId};source:capability_install;added:${added.join(',')}`,
              });
            },
          })
        : undefined;
      const memoryWorkspace =
        assistant.memoryEnabled && isMemoryWorkspaceEnabled(deps)
          ? createMemoryWorkspaceBridge(workspace, assistant.id)
          : undefined;
      return {
        signal,
        knowledgeBaseIds: assistant.knowledgeBaseIds,
        visionCapable: opts?.visionCapable ?? false,
        // v4.11：回合级网页缓存供 read_fetched 续读
        webCache: new Map(),
        ...(opts?.webFetchMaxBytes ? { webFetchMaxBytes: opts.webFetchMaxBytes } : {}),
        ...(opts?.webFetchFirstChunkChars ? { webFetchFirstChunkChars: opts.webFetchFirstChunkChars } : {}),
        ...(conversationId ? { conversationId } : {}),
        ...(deps.agentPolicy ? { policyDomains: deps.agentPolicy().domains } : {}),
        ...(deps.search ? { searchWeb: deps.search.search } : {}),
        ...(deps.search
          ? { localSearchEndpoint: localSearchEndpointOf(deps.search.getSettings()) }
          : {}),
        ...artifactWriter,
        assistantId: assistant.id,
        ...(catalog
          ? {
              searchCapabilities: (input: Parameters<NonNullable<ToolContext['searchCapabilities']>>[0]) => catalog.search(input),
              installCapability: (input: Parameters<NonNullable<ToolContext['installCapability']>>[0]) => catalog.install(input.catalogId),
              listCapabilities: () => catalog.listInstalled(),
              ...(bindReadOnlyTools ? { bindTools: bindReadOnlyTools } : {}),
            }
          : {}),
        ...(deps.audit
          ? {
              governanceAudit: (input: Parameters<NonNullable<ToolContext['governanceAudit']>>[0]) => {
                deps.audit!.safeAppend({ actor: 'agent', ...input });
              },
            }
          : {}),
        ...(conversationId && deps.workPlans
          ? {
              writeTodos: (todos: Parameters<NonNullable<ToolContext['writeTodos']>>[0]) => {
                const plan = deps.workPlans!.writeTodos(conversationId, todos);
                return { planId: plan.id, done: plan.completedSteps, total: plan.totalSteps };
              },
            }
          : {}),
        ...(memoryWorkspace ? { memoryWorkspace } : {}),
        ...createStoryRecallContext(deps, assistant),
        // v6.3 M3：每轮新建配额，工具调用之间共享
        ...(deps.pet
          ? { pet: { ...deps.pet, budget: { calls: 0, sequences: 0 } } }
          : {}),
        ...(opts?.opsMode ? { ops: createOpsToolBridge(deps, { conversationId: conversationId ?? null }) } : {}),
        retrieve: (query, topK, retrieveSignal) =>
          retrieval.retrieveMany({
            knowledgeBaseIds: assistant.knowledgeBaseIds,
            query,
            topK: topK || DEFAULT_RETRIEVAL_TOP_K,
            signal: retrieveSignal,
          }),
      };
    },
  };
}
