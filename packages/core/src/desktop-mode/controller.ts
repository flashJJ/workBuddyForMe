import {
  createDesktopModeState,
  isCompanionTaskUpdateBlocked,
  requestDesktopControl,
  sanitizeDesktopMode,
  transitionDesktopMode,
} from './machine';
import type {
  DesktopMode,
  DesktopModeChangeResult,
  DesktopModeController,
  DesktopModeRequestResult,
  DesktopModeState,
  DesktopModeSwitchOptions,
  DesktopModeTaskRunnerPort,
  DesktopModeView,
} from './types';

/**
 * v7.39 三模式控制器（候选 30）：
 * - 把纯状态机的过渡效果落到 taskRunner 的按 runId pause/resume；
 * - 只操作过渡效果列出的任务，不做全局清理，也不改变默认任务执行/审批链（D-1）；
 * - 单实例内存态；由任务控制路由复用，生产环境随 orchestrator 单例存活。
 */
export function createDesktopModeController(input: {
  taskRunner: DesktopModeTaskRunnerPort;
  initialMode?: DesktopMode | string;
  now?: () => number;
}): DesktopModeController {
  const now = input.now ?? (() => Date.now());
  let state: DesktopModeState = createDesktopModeState(input.initialMode);

  const readTasks = () =>
    input.taskRunner.listActiveRuns().map((run) => {
      const createdAt = run.createdAt ? Date.parse(run.createdAt) : Number.NaN;
      return {
        id: run.id,
        status: run.status,
        ...(Number.isFinite(createdAt) ? { createdAt } : {}),
        ...(run.agentMode ? { agentMode: run.agentMode } : {}),
      };
    });

  const setMode = (
    mode: DesktopMode,
    options: DesktopModeSwitchOptions = {},
  ): DesktopModeChangeResult => {
    const nextMode = sanitizeDesktopMode(mode);
    const transition = transitionDesktopMode(state, nextMode, readTasks(), options);
    const paused: string[] = [];
    const pauseFailed: string[] = [];
    for (const id of transition.paused) {
      if (input.taskRunner.pause(id)) paused.push(id);
      else pauseFailed.push(id);
    }
    const pausedByControl = pauseFailed.length
      ? transition.state.pausedByControl.filter((id) => !pauseFailed.includes(id))
      : transition.state.pausedByControl;
    state = { ...transition.state, pausedByControl };
    let resumed: string | null = null;
    if (transition.resumed) {
      if (input.taskRunner.resume(transition.resumed)) {
        resumed = transition.resumed;
      } else if (state.mode === 'control') {
        // 恢复失败（任务刚好消失/结束）时不保留让出标记，也不误报 manual 之外的残留
        state = { ...state, pausedByControl: state.pausedByControl.filter((id) => id !== transition.resumed) };
      }
    }
    return {
      mode: state.mode,
      changed: transition.changed,
      paused,
      resumed,
      manual: [...transition.manual],
    };
  };

  return {
    getMode() {
      return state.mode;
    },
    getView(): DesktopModeView {
      return { mode: state.mode, pendingControlRequest: state.pendingControlRequest };
    },
    setMode,
    requestControl(taskId = null): DesktopModeRequestResult {
      const result = requestDesktopControl(state, taskId, now());
      state = result.state;
      return {
        accepted: result.accepted,
        mode: state.mode,
        pendingTaskId: state.pendingControlRequest?.taskId ?? null,
        ...(result.reason ? { reason: result.reason } : {}),
      };
    },
    canUpdateTask(task) {
      return !isCompanionTaskUpdateBlocked(state.mode, task);
    },
  };
}
