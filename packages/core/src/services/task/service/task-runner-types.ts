import type { TaskCancelSource, TaskRunView } from '@wbfm/shared/schemas';
import type { TaskLoopControl, TaskLoopEvent, TaskLoopParams } from '../../../agent/control';
import type { TaskPlanner } from '../../../agent/types';
import type { RunEventBus } from '../../../agents/runtime/run-event-bus';
import type { SessionCapabilityView } from '../../../tools/capability-view';
import type { DesktopRunControlRegistry } from '../../action-tickets/index';

/** 任务运行器类型契约（从 task-runner-service.ts 外提，守 260 行预警） */

export interface ActiveRun {
  control: TaskLoopControl;
  abort: AbortController;
  bus: RunEventBus<TaskLoopEvent>;
  done: Promise<void>;
  /** 当前已广播帧数（= seq 上界） */
  seq: number;
  /** v7.10 Task 5：本 run 控制代际（stopEpoch/runGeneration 由 runControl 统一推进） */
  runGeneration: number;
}

export interface TaskStartParams {
  /** 已在仓储创建（queued 状态）的运行记录 */
  run: TaskRunView;
  planner: TaskPlanner;
  allowedTools: string[];
  visionCapable: boolean;
  /** v7.36-22：启动冻结的任务能力视图；提供时以视图 allowedTools 为准并写来源指纹审计 */
  capabilityView?: SessionCapabilityView;
  /** v7.36：任务类型（缺省按工具白名单推导） */
  taskKind?: 'execution' | 'qa';
  /** v7.36：改口证据边界（只统计 stepIndex 大于该值的成功动作；默认 0） */
  evidenceBoundaryStepIndex?: number;
  observeToolName?: string;
  /** v1.4 M2：知识注入与观察模式（协作 Executor 使用；v7.54 起桌面任务同样注入有效知识库） */
  knowledgeBaseIds?: string[];
  retrieve?: TaskLoopParams['retrieve'];
  /** v7.54：已授权知识库名称（与 knowledgeBaseIds 对应，提示词展示用） */
  knowledgeBaseNames?: string[];
  observeMode?: 'screen' | 'tool';
  /** v4.9：启动时装配的会话上下文块（桌面任务注入决策提示词） */
  contextBlock?: string;
}

export interface TaskRunnerService {
  /**
   * 启动后台作业并返回观察迭代器（含本场回放）。
   * 同一 runId 已活跃时直接返回观察迭代器（不重复启动、不抛 409）。
   */
  start(params: TaskStartParams): AsyncIterableIterator<TaskLoopEvent>;
  /** 只读观察（活跃返回总线迭代器；非活跃 null） */
  observe(runId: string, sinceSeq?: number): AsyncIterableIterator<TaskLoopEvent> | null;
  /** 等待运行结束（测试 / 完成回投用；非活跃立即 resolve） */
  awaitCompletion(runId: string): Promise<void>;
  stop(runId: string, options?: { source?: TaskCancelSource }): boolean;
  pause(runId: string): boolean;
  resume(runId: string): boolean;
  stopAll(): number;
  /** v7.37：运行中改口（补充要求送到活跃运行，下一步观察生效）；非活跃/空文本返回 false */
  steer(runId: string, text: string): boolean;
  /** v7.37：只读列出当前活跃运行视图（控制意图归属校验与进度摘要共用） */
  listActiveRuns(): TaskRunView[];
  isActive(runId: string): boolean;
  activeRunIds(): string[];
}

export interface TaskRunnerDeps {
  ownerId?: string;
  /** v2.8：终端回调（完成回投；只调用一次） */
  onComplete?: (run: TaskRunView) => void;
  /** v7.10 Task 5：运行控制代际（stop/stopAll/急停推进 stopEpoch，redeem 复核同一来源） */
  runControl?: DesktopRunControlRegistry;
  /** v7.71 U5-2：停止根路径同步触发的演出/观察停止（幂等、非阻塞；失败吞错） */
  stopPerformance?: (input: { runId?: string; runGeneration?: number; reason: string; source?: TaskCancelSource }) => void;
}
