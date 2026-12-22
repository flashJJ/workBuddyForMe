import type {
  FlowEventPayload,
  FlowTrigger,
  FlowUnattendedPolicy,
} from '@wbfm/shared/types';
import type { ServiceDeps } from '../../../services/base/deps';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { RetrievalService } from '../../../retrieval/retrieval-service';
import type { WorkflowRunRepository } from '@wbfm/database';
import type { AgentRunService } from '../../../agents/index';
import type { CompiledFlow, FlowCheckpoint } from '../../graph/types';
import type { FlowWaitRegistry } from '../wait-registry';
import type { DesktopActionRuntime } from '../../../agent/desktop-action/types';

export interface FlowExecutionParams {
  runId: string;
  workflowId: string;
  version: number;
  input: Record<string, unknown>;
  trigger: FlowTrigger;
  /** manual=true（可挂起等待内联授权）；chat/api/mcp=false */
  interactive: boolean;
  /** v0.9：api/mcp 触发时的端点策略快照（创建 run 时固化；manual/chat 不传） */
  unattendedPolicy?: FlowUnattendedPolicy;
  /** v0.9 重放：仅执行祖先闭包内节点 */
  onlyNodeIds?: ReadonlySet<string>;
  /** v0.9 节点重放目标（跑到该节点即收尾） */
  replayTargetId?: string;
  /** v4.23：续跑检查点（启动恢复时注入） */
  checkpoint?: FlowCheckpoint;
  /** v4.23：续跑原因（写入 run_started） */
  resumeReason?: string;
}

export interface ActiveEntry {
  abort: AbortController;
}

export interface FlowExecutorDeps {
  deps: ServiceDeps;
  runtime: ToolRuntime;
  runs: WorkflowRunRepository;
  waiters: FlowWaitRegistry;
  retrieval: RetrievalService;
  active: Map<string, ActiveEntry>;
  /** v1.4：agent 节点协作运行服务 */
  agentRuns?: AgentRunService;
  /** v7.10 Task 4：服务端桌面动作运行时（缺省不开放桌面写，flow 桌面写经受控生命周期） */
  desktopActions?: DesktopActionRuntime | null;
}

export interface FlowExecutor {
  /**
   * 执行一个已认领（claimQueued）或直接发起（chat）的 run，产出事件流。
   * 调用方负责迭代并把事件发布给观察者；本生成器只负责执行、落库与 active 收尾。
   */
  execute(compiled: CompiledFlow, params: FlowExecutionParams): AsyncGenerator<FlowEventPayload>;
}
