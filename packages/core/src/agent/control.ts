import type { SseEvent } from '@wbfm/shared/api';
import type { TaskRunView } from '@wbfm/shared/schemas';
import type { OrchestratorEvent } from '../chat/base/types';
import type { ServiceDeps } from '../services/base/deps';
import type { ToolRuntime } from '../tools/tool-runtime';
import type { ToolContext } from '../tools/types';
import type { TaskPlanner } from './types';
import type { ActionProviderIdentity } from '../tools/guard/action-context';
import type { DesktopActionRuntime } from './desktop-action/types';

/** 循环对外事件：task 时间线事件（wire 真源派生）+ 门控/工具事件（透传 SSE） */
export type TaskLoopEvent = SseEvent<'task'> | OrchestratorEvent;

export type TaskControlState = 'running' | 'paused' | 'stopped';

/**
 * 任务运行控制句柄：暂停/继续/终止。
 * 纯内存实现（单实例本地应用）；web 层按 runId 登记，急停热键经控制通道触发 stop。
 */
export interface TaskLoopControl {
  readonly state: TaskControlState;
  pause(): void;
  resume(): void;
  stop(): void;
  /** paused 时挂起直至 resume/stop；其余状态立即返回 */
  waitIfPaused(): Promise<void>;
  /** v7.37：运行中改口——追加用户补充要求（仅数据）；已停止/空文本返回 false */
  steer(text: string): boolean;
  /** v7.37：取出并清空待注入的补充要求（FIFO） */
  drainSteer(): string[];
}

export function createTaskLoopControl(): TaskLoopControl {
  let state: TaskControlState = 'running';
  let waiters: Array<() => void> = [];
  let steerQueue: string[] = [];
  const release = () => {
    const pending = waiters;
    waiters = [];
    for (const wake of pending) wake();
  };
  return {
    get state() {
      return state;
    },
    pause() {
      if (state === 'running') state = 'paused';
    },
    resume() {
      if (state === 'paused') {
        state = 'running';
        release();
      }
    },
    stop() {
      state = 'stopped';
      // v7.39：停止只清本 run 自己的改口队列（不残留到终态之后）
      steerQueue = [];
      release();
    },
    waitIfPaused() {
      if (state !== 'paused') return Promise.resolve();
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    },
    steer(text) {
      const clipped = text.trim();
      if (!clipped || state === 'stopped') return false;
      steerQueue.push(clipped);
      return true;
    },
    drainSteer() {
      if (steerQueue.length === 0) return [];
      const drained = steerQueue;
      steerQueue = [];
      return drained;
    },
  };
}

export interface TaskLoopParams {
  deps: ServiceDeps;
  runtime: ToolRuntime;
  planner: TaskPlanner;
  /** 已创建（queued）的运行记录；循环负责推进状态机 */
  run: TaskRunView;
  /** 本任务可用工具白名单（决策提示与执行双重校验） */
  allowedTools: string[];
  /** v7.36：任务类型（缺省按工具白名单推导；unknown 仅记录证据摘要，不降级） */
  taskKind?: 'execution' | 'qa';
  /** v7.36：改口证据边界（只统计 stepIndex 大于该值的成功动作；默认 0） */
  evidenceBoundaryStepIndex?: number;
  /** 模型是否具备视觉能力（观察步截图是否注入决策） */
  visionCapable: boolean;
  /** 急停信号（全局热键/客户端断开） */
  signal?: AbortSignal;
  control?: TaskLoopControl;
  /** 观察工具名（默认 screen_snapshot，测试可替换） */
  observeToolName?: string;
  /**
   * v1.4 M2：知识能力注入（修复 D2 硬编码空），v1.5 支持多库。
   * 缺省 knowledgeBaseIds=[]/retrieve=空——桌面任务服务原行为不变；
   * 协作 Executor 的 tool 模式注入生效知识库集合与 RAG 检索回调。
   */
  knowledgeBaseIds?: string[];
  retrieve?: ToolContext['retrieve'];
  /** v1.4 M2：观察模式（screen=截图循环；tool=无截图，观察内容=工具结果/检索片段） */
  observeMode?: 'screen' | 'tool';
  /**
   * v1.4 热修：协作子任务完整上下文（tool 模式注入决策提示词）。
   * 桌面直派任务缺省——goal 本身即完整指令。
   */
  subtaskBrief?: string;
  subtaskAcceptance?: string[];
  /** 已授权知识库名称（与 knowledgeBaseIds 对应，提示词展示用） */
  knowledgeBaseNames?: string[];
  /** v4.7：会话上下文块（注入每个决策回合） */
  contextBlock?: string;
  /** v7.10 Task 4：服务端桌面动作运行时（缺省取 deps.desktopActions；仍缺 dispatch 则真实写关闭） */
  desktopActions?: DesktopActionRuntime;
  /** v7.10 Task 4：服务端可信目标绑定（来自目标 registry/观察；模型不可提供） */
  desktopTarget?: {
    targetId: string;
    generation: number;
    source?: string;
    origin?: string;
    providerIdentity?: ActionProviderIdentity;
  };
  /** v7.10 Task 4：运行代际/停止代际（ActionBinding 与 AttemptGrant 绑定用，缺省 1） */
  runGeneration?: number;
  stopEpoch?: number;
}
