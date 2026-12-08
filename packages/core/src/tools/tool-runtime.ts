import type { Assistant } from '@wbfm/shared/types';
import { parseFlowToolName, type ToolDescriptor } from '@wbfm/shared/schemas';
import { ARTIFACT_MAX_PER_TURN, ARTIFACT_TURN_MAX_BYTES } from '@wbfm/shared/constants';
import type { ServiceDeps } from '../services/base/deps';
import { createRetrievalService, DEFAULT_RETRIEVAL_TOP_K } from '../retrieval/retrieval-service';
import { createMcpTool } from '../mcp/mcp-tool';
import type { Tool, ToolContext, ToolMap } from './types';
import { currentTimeTool } from './current-time-tool';
import { todoWriteTool } from './todo-write-tool';
import { knowledgeSearchTool } from './knowledge-search-tool';
import { webSearchTool } from './web/web-search-tool';
import { localSearchEndpointOf } from './web/local-search';
import {
  capabilityInstallTool,
  capabilityListTool,
  capabilitySearchTool,
} from './capability/capability-tools';
import { artifactWriteTool } from './artifact/artifact-write-tool';
import { diagramRenderTool } from './diagram/diagram-render-tool';
import { fetchWebpageTool } from './fetch-webpage-tool';
import { readFetchedTool } from './web/read-fetched-tool';
import { screenSnapshotTool } from './computer/screen-snapshot-tool';
import { createInputTools } from './computer/input-tools';
import { createWindowTools } from './computer/window-tools';
import { createBrowserTools } from './computer/browser-tools';
import { createComputerChannelClient } from '../computer/channel-client';
import { describeMcpTool, describeTool } from './descriptor';
import { memoryTools, createMemoryWorkspaceBridge } from './memory';
import { createMemoryWorkspaceService, isMemoryWorkspaceEnabled } from '../workspace/memory';
import { PET_PERFORM_TOOLS, injectPetTools } from './pet/perform-tools';
import { storyRecallTool } from './story-line/story-recall-tool';
import { recallStory, renderStoryRecall } from '../story-line/review-recall';

/** 全部内置工具（默认全部关闭，由助手白名单开启） */
const ALL_TOOLS: Record<string, Tool> = {
  current_time: currentTimeTool,
  knowledge_search: knowledgeSearchTool,
  web_search: webSearchTool,
  fetch_webpage: fetchWebpageTool,
  read_fetched: readFetchedTool,
  screen_snapshot: screenSnapshotTool,
  todo_write: todoWriteTool,
  // v2.17 M4：能力目录检索与安装代理
  capability_search: capabilitySearchTool,
  capability_install: capabilityInstallTool,
  // v2.30：已安装能力清单
  capability_list: capabilityListTool,
  // v2.18 M1：产物文件
  artifact_write: artifactWriteTool,
  // v2.18 M2：结构化图表
  diagram_render: diagramRenderTool,
  // v7：已确认周回顾与授权故事事件，助手身份由 createContext 绑定
  story_recall: storyRecallTool,
};

// v0.7 M2：键鼠 / 窗口 / UIA 工具组（共用一个控制通道客户端）
for (const tool of [
  ...createInputTools(createComputerChannelClient()),
  ...createWindowTools(createComputerChannelClient()),
  ...createBrowserTools(createComputerChannelClient()),
]) {
  ALL_TOOLS[tool.name] = tool;
}

// v6.3 M3：桌宠表演工具（deps.pet 存在时自动注入对话）
for (const tool of PET_PERFORM_TOOLS) ALL_TOOLS[tool.name] = tool;

export interface ResolvedTool {
  tool: Tool;
  /** 来源标识：'builtin' | 'mcp:<serverName>' */
  source: string;
}

/** v0.6 M4：调试台展示的工具元数据（v4.3 M5 统一为 ToolDescriptor） */
export interface ToolRuntime {
  /** 按助手白名单构造可用工具映射；模型不支持工具时返回空映射 */
  buildTools(
    assistant: Assistant,
    supportsTools: boolean,
    options?: { includeFlows?: boolean },
  ): ToolMap;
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

  return {
    resolveTool,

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
      if (!supportsTools) return new Map();
      if (assistant.enabledTools.length === 0) {
        // 保留旧边界：空白名单不注入 flows/桌宠/工作区工具；v7 仅开放只读故事回忆。
        return assistant.memoryEnabled
          ? new Map([['story_recall', storyRecallTool]])
          : new Map();
      }
      const map = new Map<string, Tool>();
      for (const name of assistant.enabledTools) {
        const resolved = resolveTool(name);
        if (resolved) map.set(name, resolved.tool);
      }
      // v4.11：已发布流程自动作为工具注入对话（白名单不感知 flow:<id>，不覆盖显式项）
      // 轻量回合（寒暄/澄清）可按需关闭，减少工具声明对首字延迟的影响
      if (options?.includeFlows !== false) {
        for (const tool of deps.flowToolLister?.() ?? []) {
          if (!map.has(tool.name)) map.set(tool.name, tool);
        }
      }
      // v4.11：分层抓取的续读工具随 fetch_webpage 自动注入，无需用户在助手设置里勾选
      if (map.has('fetch_webpage') && !map.has('read_fetched')) {
        map.set('read_fetched', readFetchedTool);
      }
      // v5.3：工作区工具随助手记忆开关自动注入，不要求用户逐项勾选
      if (assistant.memoryEnabled) {
        if (!map.has('story_recall')) map.set('story_recall', storyRecallTool);
        if (isMemoryWorkspaceEnabled(deps)) {
          for (const tool of memoryTools) {
            if (!map.has(tool.name)) map.set(tool.name, tool);
          }
        }
      }
      // v6.3 M3：桌宠工具自动注入，不要求逐项勾选
      if (deps.pet) injectPetTools(map);
      return map;
    },

    createContext(assistant, signal, opts) {
      const conversationId = opts?.conversationId;
      const catalog = deps.capabilityCatalog;
      // v2.17 M4：安装后只把只读工具追加进白名单；write/danger 与未知工具跳过。
      // 白名单落库后，下一轮 buildTools 重新构造工具声明即生效。
      // 同一轮内多次安装共享同一份可变白名单快照，避免后一次覆盖前一次的新增工具
      const enabledTools = new Set(assistant.enabledTools);
      // v2.30：单轮产物限流——上下文按回合创建，计数天然随回合重置；
      // 先检查再落盘，超限或保存失败都不计数（失败写入不留半份文件）
      let artifactCount = 0;
      let artifactBytes = 0;
      const writeArtifact = deps.artifacts
        ? (input: Parameters<NonNullable<ToolContext['writeArtifact']>>[0]) => {
            if (artifactCount >= ARTIFACT_MAX_PER_TURN) {
              throw new Error(
                `本轮产物已达上限（${ARTIFACT_MAX_PER_TURN} 个），请合并或下一轮再写`,
              );
            }
            const byteSize = Buffer.byteLength(input.content, 'utf8');
            if (artifactBytes + byteSize > ARTIFACT_TURN_MAX_BYTES) {
              throw new Error(
                `本轮产物总大小已达上限（${ARTIFACT_TURN_MAX_BYTES / 1024 / 1024}MB），请下一轮再写`,
              );
            }
            const artifact = deps.artifacts!.saveArtifact(input);
            artifactCount += 1;
            artifactBytes += artifact.byteSize;
            return artifact;
          }
        : undefined;
      const bindReadOnlyTools = deps.bindAssistantTools
        ? (toolNames: string[]) => {
            const added: string[] = [];
            const skipped: string[] = [];
            for (const name of toolNames) {
              const resolved = resolveTool(name);
              if (!resolved || (resolved.tool.permission ?? 'read') !== 'read') {
                skipped.push(name);
                continue;
              }
              if (!enabledTools.has(name)) {
                enabledTools.add(name);
                added.push(name);
              }
            }
            if (added.length > 0) deps.bindAssistantTools!(assistant.id, [...enabledTools]);
            return { added, skipped };
          }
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
        ...(opts?.webFetchFirstChunkChars
          ? { webFetchFirstChunkChars: opts.webFetchFirstChunkChars }
          : {}),
        ...(conversationId ? { conversationId } : {}),
        ...(deps.agentPolicy ? { policyDomains: deps.agentPolicy().domains } : {}),
        ...(deps.search ? { searchWeb: deps.search.search } : {}),
        ...(deps.search
          ? { localSearchEndpoint: localSearchEndpointOf(deps.search.getSettings()) }
          : {}),
        ...(writeArtifact ? { writeArtifact } : {}),
        assistantId: assistant.id,
        ...(catalog
          ? {
              searchCapabilities: (input: Parameters<NonNullable<ToolContext['searchCapabilities']>>[0]) =>
                catalog.search(input),
              installCapability: (input: Parameters<NonNullable<ToolContext['installCapability']>>[0]) =>
                catalog.install(input.catalogId),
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
                return {
                  planId: plan.id,
                  done: plan.completedSteps,
                  total: plan.totalSteps,
                };
              },
            }
          : {}),
        ...(memoryWorkspace ? { memoryWorkspace } : {}),
        recallStory: (input) => {
          const result = recallStory(deps.db, { assistantId: assistant.id }, input);
          return { output: renderStoryRecall(result),
            count: result.reviews.length + result.events.length };
        },
        // v6.3 M3：每轮新建配额，工具调用之间共享
        ...(deps.pet
          ? { pet: { ...deps.pet, budget: { calls: 0, sequences: 0 } } }
          : {}),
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
