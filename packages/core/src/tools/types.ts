import type {
  ArtifactRef,
  ArtifactWriteInput,
  Citation,
  PermissionLevel,
  ToolEvidence,
  ToolSubstep,
} from '@wbfm/shared/types';
import type { WebSearchInput, WebSearchResponse } from '@wbfm/shared/types';
import type { CapabilityKind, WorkStepStatus } from '@wbfm/shared/schemas';
import type {
  PetApproachInput,
  PetCapabilityManifest,
  PetPerformanceCommand,
  PetPerformanceReceipt,
} from '@wbfm/shared/schemas';
import type { ToolDefinition } from '@wbfm/ai';
import type { StoryRecallInput } from '@wbfm/shared/schemas';
import type { WbfmOpsToolBridge } from '@wbfm/shared/ops';
import type { RetrievedChunk } from '../retrieval/contracts/retrieval-contracts';
import type { DesktopObservationPayload } from '../computer/browser-observation/types';
import type {
  CapabilityCatalogInstallResult,
  CapabilityCatalogSearchItem,
  CapabilityInventoryItem,
} from '../capabilities/catalog/types';
import type { PetProgramStore } from '../pet/program-service';

/** v4.11：回合级已抓取页面（分层抓取：fetch_webpage 写入，read_fetched 读取） */
export interface CachedWebPage {
  url: string;
  title: string | null;
  text: string;
  outline: string[];
  /** 抓取时是否因字节上限被截断 */
  truncated: boolean;
  fetchedAt: number;
}

/** v5.3 工作区工具桥：工具不直接访问数据库，由运行时绑定当前助手。 */
export interface MemoryWorkspaceToolBridge {
  list(prefix?: string): Array<{
    path: string;
    title: string;
    sizeBytes: number;
    version: number;
    updatedAt: string;
  }>;
  read(
    path: string,
    offset?: number,
    limitBytes?: number,
  ): { content: string; version: number; sizeBytes: number; truncated: boolean };
  search(
    query: string,
    limit?: number,
  ): Array<{ path: string; title: string; snippet: string; score: number }>;
  write(
    path: string,
    content: string,
    expectedVersion?: number,
  ): { path: string; version: number };
  append(path: string, content: string): { path: string; version: number };
  link(fromPath: string, toPath: string): { ok: boolean };
  history(
    path: string,
    limit?: number,
  ): Array<{ version: number; actor: string; createdAt: string }>;
  delete(path: string): { ok: boolean };
  restore(path: string, version: number): { path: string; version: number };
  /** v5.5：只创建 T2 复核项，不直接写记忆或固定项 */
  proposeChange(
    input:
      | { kind: 'constraint'; content: string; subjectKey?: string; reason?: string }
      | { kind: 'pinned'; memoryId: string; pinned: boolean; reason?: string },
  ): { reviewId: string; expiresAt: string | null };
}

export type { PetProgramStore };

/** 桌宠自身配置快照（语音/桌宠设置域白名单；pet_comfort / pet_config 读写用） */
export interface PetToolConfigSnapshot {
  petSize: 'xxs' | 'xs' | 'sm' | 'md' | 'lg';
  petScale: number;
  petOpacity: number;
  petQuietMode: boolean;
  petClickThrough: boolean;
  petPresenceEnabled: boolean;
  petPresenceSensitivity: 'low' | 'balanced' | 'high';
  petTypingEnabled: boolean;
  petScenePropsEnabled: boolean;
  petPrivacyMode: 'off' | 'manual' | 'auto';
  petRoamingEnabled: boolean;
  petRoamingPausePolicy: 'conservative' | 'standard';
  proactiveEnabled: boolean;
  proactiveIdleSeconds: number;
}

/** 桌宠自身配置桥（web 容器注入；未提供时 pet_comfort / pet_config 明确不可用） */
export interface PetToolConfigBridge {
  read(): PetToolConfigSnapshot;
  update(
    patch: Partial<PetToolConfigSnapshot>,
  ): Promise<PetToolConfigSnapshot> | PetToolConfigSnapshot;
}

/** v6.3 M3：桌宠表演桥（由 web 容器注入；未提供时宠物工具明确不可用） */
export interface PetToolBridge {
  /** 允许 Web 侧查询当前 rig/目录；通道失败时由注入方回落静态清单。 */
  capabilities(): PetCapabilityManifest | Promise<PetCapabilityManifest>;
  perform(
    command: PetPerformanceCommand,
    signal?: AbortSignal,
  ): Promise<PetPerformanceReceipt>;
  /** v7.9：经桌面控制通道请求桌宠接近/指向已观察目标（pet_approach 复用同一通道） */
  approach?(
    input: PetApproachInput,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; open?: boolean; modelId?: string }>;
  /** v6.3 M3b：她的小节目（缺省时 programId 复用不可用） */
  programs?: PetProgramStore;
  /** v6.3 M3b：停止当前表演（导演台停止入口） */
  stop?: () => Promise<void>;
  /** 真机修复：她的自身大小/行为配置读写（pet_comfort / pet_config） */
  config?: PetToolConfigBridge;
}

/** 每轮表演配额：3 次调用、最多 1 段 sequence */
export interface PetToolBudget {
  calls: number;
  sequences: number;
}

/** 运行时下发给工具的单轮会话（budget 随回合新建） */
export interface PetToolSession extends PetToolBridge {
  budget: PetToolBudget;
}

/** 工具执行时可使用的能力（由编排器按本轮对话注入） */
export interface ToolContext {
  signal?: AbortSignal;
  /** 当前生效的知识库 id 集合（助手多库绑定 / 协作子任务单库收敛）；空集时 knowledge_search 直接拒绝 */
  knowledgeBaseIds: string[];
  /** 向量检索回调（复用 RAG 检索内核） */
  retrieve: (
    query: string,
    topK: number,
    signal?: AbortSignal,
  ) => Promise<RetrievedChunk[]>;
  /** v0.7 M1：本轮对话模型是否具备视觉能力（screen_snapshot 据此决定是否携带图片） */
  visionCapable?: boolean;
  /** v4.11：回合级网页缓存（read_fetched 依赖；缺省时工具明确返回不可用） */
  webCache?: Map<string, CachedWebPage>;
  /** v4.11：单页首块正文长度（字符），由检索深度档位下发 */
  webFetchFirstChunkChars?: number;
  /**
   * v0.8：工具内部子步骤进度回调（flow 工具逐节点执行时上报，对话 SSE 实时展示）。
   * 同一子步骤 id 会先 running 后 ok/error/skipped。
   */
  onSubstep?: (substep: ToolSubstep) => void;
  /** v2.8：当前会话 id（todo_write 等会话级工具使用） */
  conversationId?: string;
  /** v2.13 M5：任务运行 id（隔离网页会话按运行分区） */
  runId?: string;
  /** 单页抓取字节上限（设置页可调；缺省 2MB） */
  webFetchMaxBytes?: number;
  /** v2.13 M5：当前策略域名规则（desktop 在重定向时复核） */
  policyDomains?: { allow: string[]; deny: string[] };
  /** v2.13 M5：工具侧治理事件（浏览器导航被拒等） */
  governanceAudit?: (input: {
    kind: 'policy_denied';
    tool: string;
    reasonCode: string;
    outcome?: string;
  }) => void;
  /** v2.17：联网搜索回调（未配置时 web_search 返回可执行错误） */
  searchWeb?: (input: WebSearchInput, signal?: AbortSignal) => Promise<WebSearchResponse>;
  /** v4.16：本机 SearXNG 端点（仅在 provider=searxng 且指向本机时下发） */
  localSearchEndpoint?: string;
  /** v2.17：当前助手 id（能力安装后回写白名单用） */
  assistantId?: string;
  /** v2.17：能力目录检索（未提供时 capability_search 明确返回不可用） */
  searchCapabilities?: (input: {
    query: string;
    kind?: CapabilityKind;
  }) => CapabilityCatalogSearchItem[];
  /** v2.17：能力安装（权限门已完成 HITL 后才执行） */
  installCapability?: (input: {
    catalogId: string;
    reason?: string;
  }) => CapabilityCatalogInstallResult;
  /** v2.30：已安装能力清单（含目录 effects/toolNames），供 capability_list 与审批详情使用 */
  listCapabilities?: () => CapabilityInventoryItem[];
  /** v2.17：安装后把只读工具追加到当前助手白名单；非只读工具跳过 */
  bindTools?: (toolNames: string[]) => { added: string[]; skipped: string[] };
  /** v2.18：写入产物文件（未提供时 artifact_write 返回不可用） */
  writeArtifact?: (input: ArtifactWriteInput) => ArtifactRef;
  /** v2.8：写入会话待办清单（未提供时 todo_write 直接拒绝） */
  writeTodos?: (todos: Array<{ title: string; status?: WorkStepStatus }>) => {
    planId: string;
    done: number;
    total: number;
  };
  /** v5.3：当前助手工作区桥（未提供时 memory_* 工具明确返回不可用） */
  memoryWorkspace?: MemoryWorkspaceToolBridge;
  /** v7：由运行时绑定当前助手；模型不能提供或替换 assistantId。 */
  recallStory?: (input: StoryRecallInput) => { output: string; count: number };
  /** v6.3 M3：桌宠表演桥与本轮配额（未提供时 pet_* 工具明确返回不可用） */
  pet?: PetToolSession;
  /** v7.56：WBFM Ops 只读桥（仅显式授权的桌宠指挥模式会话注入；缺省时 wbfm_* 明确不可用） */
  ops?: WbfmOpsToolBridge;
}

/** 工具结果携带的图片（如屏幕截图），由编排器落盘为附件并注入视觉消息 */
export interface ToolResultImage {
  mimeType: string;
  dataBase64: string;
}

/** 工具执行结果：output 回灌模型，summary 用于界面展示 */
export interface ToolResult {
  ok: boolean;
  output: string;
  summary: string;
  /** knowledge_search 命中时透传引用角标 */
  citations?: Citation[];
  /** v0.7 M1：图片结果（仅视觉模型轮次产出） */
  images?: ToolResultImage[];
  /** v0.8：工具内部子步骤快照（flow 工具逐节点执行结果，落 tool_trace） */
  substeps?: ToolSubstep[];
  /** v2.18：本次调用产出的文件（对话产物卡片展示） */
  artifacts?: ArtifactRef[];
  /** v2.18 M5：出处/覆盖/未覆盖（只展示，不入模） */
  evidence?: ToolEvidence;
  /**
   * v2.27：本轮已对同一目标连续失败达到上限，工具侧已改为降级（不再重试）。
   * 目前仅 fetch_webpage 的网络/超时/过大类失败使用。
   */
  degraded?: boolean;
  /** v4.16：本机搜索服务未运行，编排器可询问用户一键启动后重试 */
  needsLocalSearchStart?: { endpoint: string };
  /** v7.10 Task 4：只读观察产出的结构化目标（仅 core 服务端绑定用；不入模型、不落库） */
  desktopObservation?: DesktopObservationPayload;
  /** v7.10 Task 5：外部调用可能已产生副作用但无法确认结果（outcome_unknown；禁止自动重试） */
  outcomeUnknown?: boolean;
}

/** 工具统一接口（v0.6：内置与 MCP 工具同构；name 为全局限定名） */
export interface Tool {
  name: string;
  description: string;
  /** OpenAI function-calling 参数 JSON Schema */
  parameters: Record<string, unknown>;
  /** v0.6 M2：权限分级（read/write/danger）；未标注默认 read */
  permission?: PermissionLevel;
  /** v2.17：即使策略/模式允许也必须 HITL（能力安装等不可静默操作） */
  alwaysConfirm?: boolean;
  /** v6.3：单次执行超时覆盖（缺省 15s；长序列表演需要更长） */
  timeoutMs?: number;
  run(rawArgs: unknown, ctx: ToolContext): Promise<ToolResult>;
}

export type ToolMap = ReadonlyMap<string, Tool>;

/** 工具参数错误：执行器捕获后回灌模型，给一次自我纠正机会 */
export class ToolArgError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolArgError';
  }
}

/** 工具映射为下发给模型的函数声明 */
export function toToolDefinitions(tools: Tool[]): ToolDefinition[] {
  return tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}
