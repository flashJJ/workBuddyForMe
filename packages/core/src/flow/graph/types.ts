import type {
  AgentBudget,
  AgentRunView,
  FlowGraph,
  FlowEdge,
  FlowNode,
  FlowNodeType,
  SceneContextSnapshotPayload,
} from '@wbfm/shared/schemas';
import type {
  FlowEventPayload,
  FlowTrigger,
  AgentNodeInnerEvent,
  PermissionLevel,
  ProviderModel,
} from '@wbfm/shared/types';
import type { ChatProvider } from '@wbfm/ai';
import type { RetrievedChunk } from '../../retrieval/retrieval-service';
import type { Tool, ToolResult } from '../../tools/types';

/**
 * v0.8 Flow Studio 执行内核类型。
 * 编译器产出 CompiledFlow（无环图的拓扑计划），引擎按计划顺序执行并产出 SSE 事件。
 */

/** 下游引用：condition 节点带 true/false 分支句柄；edgeId 供分支剪枝 */
export interface SuccessorRef {
  node: string;
  edgeId: string;
  handle?: 'true' | 'false';
}

export interface CompiledFlow {
  graph: FlowGraph;
  nodesById: Map<string, FlowNode>;
  edgesById: Map<string, FlowEdge>;
  /** Kahn 拓扑序（M1 顺序执行；同层并发为 v0.9） */
  order: string[];
  startNodeId: string;
  endNodeIds: string[];
  predecessors: Map<string, string[]>;
  successors: Map<string, SuccessorRef[]>;
}

/** 运行期节点输出作用域：nodeId → 该节点作用域（普通节点 {outputs}，start 另挂 params） */
export type FlowScope = Map<string, Record<string, unknown>>;

/** 引擎内部节点终态（节点失败即终止整个运行） */
export type FlowNodeState = 'succeeded' | 'skipped' | 'failed';

/** v4.23 续跑检查点：已落库的节点终态 */
export interface CheckpointNode {
  nodeId: string;
  status: 'succeeded' | 'skipped';
  outputs?: Record<string, unknown>;
}

export interface FlowCheckpoint {
  runId: string;
  nodes: CheckpointNode[];
  lastSucceededNodeId: string | null;
}

/** 人工节点等待结果 */
export interface FlowHumanDecision {
  approved: boolean;
  values: Record<string, unknown>;
}

export interface FlowToolConfirmationRequest {
  nodeId: string;
  toolName: string;
  permission: PermissionLevel;
  argsSummary: string;
}

/** 模型解析结果（与 chat/model-resolver 的 ResolvedChatTarget 同构，避免节点依赖 Assistant） */
export interface FlowChatTarget {
  provider: ChatProvider;
  model: ProviderModel;
}

/**
 * 节点处理器运行上下文（由 run-service 按运行注入；引擎测试可只给最小子集）。
 * 回调缺失时，依赖它的节点失败并给出明确错误。
 */
export interface FlowExecutionContext {
  signal?: AbortSignal;
  /** start 节点声明的流程入参（运行时实际值） */
  input: Record<string, unknown>;
  scope: FlowScope;
  /** 触发方式（人工节点/危险工具门控据此区分有人/无人值守） */
  trigger: FlowTrigger;
  /** 是否具备交互式等待能力（试运行 SSE=true；对话触发 M1 自动拒绝等待类节点） */
  interactive: boolean;

  // ── M1 能力回调（均可选；处理器内按需调用） ──
  resolveChatTarget?(
    config: { modelId?: string | null },
  ): Promise<FlowChatTarget> | FlowChatTarget;
  retrieve?(query: string, knowledgeBaseId: string, topK: number): Promise<RetrievedChunk[]>;
  resolveTool?(name: string): Promise<Tool | null> | Tool | null;
  executeTool?(tool: Tool, args: unknown): Promise<ToolResult>;
  /**
   * v7.10 Task 4：桌面写工具专用执行回调（仅交互式显式授权后由 tool 节点调用）。
   * 缺省回落 executeTool（仍被 GuardedToolExecutor 拒绝），绝不因 flow 授权别名绕过执行链。
   */
  executeDesktopTool?(input: {
    tool: Tool;
    args: unknown;
    approval: 'hitl';
  }): Promise<ToolResult>;
  /** v7.10 Task 4：节点级桌面写授权来源（仅引擎注入，不来自节点配置/模型） */
  activeToolApproval?: 'hitl';
  /**
   * 工具节点当前已解析并通过门控的工具（仅引擎执行 tool 节点时注入）。
   * 工具处理器据此调用，避免二次解析。
   */
  activeTool?: Tool;
  /** 同步/快速检查是否已有授权记忆（all / 本运行级 grant） */
  checkToolAllowed?(toolName: string, permission: PermissionLevel): boolean | Promise<boolean>;
  /** 显式 deny 记录优先于授权与 read 默认放行 */
  isToolExplicitlyDenied?(toolName: string): boolean;
  /**
   * v0.9 无人值守门控（trigger=api/mcp 时引擎优先使用，跳过 HITL 链）：
   * 返回 allow/deny + 原因；read 工具不会进入该回调。
   */
  evaluateUnattended?(
    toolName: string,
    permission: PermissionLevel,
  ): { allowed: boolean; reason: string };
  /** 交互式工具授权（挂起等待；非交互环境直接返回 false） */
  requestToolConfirmation?(req: FlowToolConfirmationRequest): Promise<boolean>;
  /** v5.0：agent 内部工具被无人值守策略拒绝时写审计 */
  auditToolDenied?(input: {
    nodeId: string;
    agentRunId: string;
    toolName: string;
    permission: PermissionLevel;
    reason: string;
  }): void;
  /** 人工节点挂起等待（非交互环境返回 approved:false） */
  requestHuman?(nodeId: string, config: Record<string, unknown>): Promise<FlowHumanDecision>;

  /** v4.9：LLM 节点发生提示词截断时写场景快照（scope=flow / scopeId=runId） */
  recordContextSnapshot?(payload: SceneContextSnapshotPayload): void;

  /**
   * v1.4 agent 节点：发起一次三角色协作（由 agent-run-service 提供）。
   * 引擎桥接内部帧为 node_agent_event；生成器返回值即终态 agent_run（取输出引用）。
   */
  startAgentCollab?(
    input: AgentCollabStartInput,
  ): Promise<{ runId: string; events: AsyncGenerator<AgentNodeInnerEvent, AgentRunView> }>;
}

/** agent 节点发起协作的入参（引擎从节点配置解析后传入） */
export interface AgentCollabStartInput {
  goal: string;
  /** 关联助手（节点未选时 null，回落系统默认模型） */
  assistantId: string | null;
  /** 节点显式绑定知识库（多库，空数组=回落助手绑定） */
  knowledgeBaseIds: string[];
  toolScopes: string[];
  budget: Partial<AgentBudget>;
  roleModelIds: {
    planner: string | null;
    executor: string | null;
    reviewer: string | null;
  };
  /** 所属工作流运行（回填 agent_runs.flow_run_id） */
  flowRunId: string;
  /** 节点标识（回填 agent_runs.node_execution_id；与 node_executions 按 run+node 关联） */
  nodeExecutionId: string;
  /** 流程级取消信号（协作随流程一并取消） */
  signal?: AbortSignal;
  /** v5.0：流程级无人值守工具门控（仅无人值守触发时注入） */
  toolGate?: (
    toolName: string,
    permission: PermissionLevel,
  ) => { allowed: boolean; reason?: string };
}

export interface FlowNodeHandler<
  C = Record<string, unknown>,
  O = unknown,
> {
  type: FlowNodeType;
  run(config: C, ctx: FlowExecutionContext): Promise<O>;
}

/** 注册表以宽类型存储（具体处理器的 config/输出在取用处收窄） */
export type FlowHandlerRegistry = Partial<
  Record<FlowNodeType, FlowNodeHandler<Record<string, unknown>, unknown>>
>;

export interface RunFlowOptions {
  workflowId: string;
  version: number;
  /** 落库后的运行 id（纯内存执行可省略，事件中 runId 为空串） */
  runId?: string;
  input?: Record<string, unknown>;
  trigger?: FlowTrigger;
  /** 交互式等待（人工/工具授权）；默认 true */
  interactive?: boolean;
  /** 覆盖/追加处理器（测试注入假节点用） */
  handlers?: FlowHandlerRegistry;
  /** 执行上下文（M1 起由 run-service 提供完整能力回调） */
  context?: Partial<Omit<FlowExecutionContext, 'input' | 'scope' | 'trigger' | 'interactive'>>;
  /**
   * v0.9 重放：仅执行该集合内节点（目标节点的祖先闭包），其余发 skipped；
   * 与 replayTargetId 配合，跑到目标节点即收尾。
   */
  onlyNodeIds?: ReadonlySet<string>;
  /** v0.9 节点重放：该节点执行完成后直接 run_succeeded（整体重跑不传） */
  replayTargetId?: string;
  /** v4.22：本次运行并发上限；缺省取 compiled.graph.parallelism ?? 1 */
  maxConcurrency?: number;
  /** v4.23：续跑检查点；缺省表示全新运行 */
  checkpoint?: FlowCheckpoint;
  /** v4.23：续跑原因（写入 run_started） */
  resumeReason?: string;
  signal?: AbortSignal;
}

/** 引擎事件就是共享契约的 flow SSE 载荷 */
export type { FlowEventPayload };
