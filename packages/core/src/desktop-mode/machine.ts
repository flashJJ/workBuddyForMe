import {
  DESKTOP_MODES,
  type DesktopMode,
  type DesktopModeState,
  type DesktopModeSwitchOptions,
  type DesktopModeTask,
  type DesktopModeTransition,
  type RequestControlResult,
} from './types';

/** v7.39 三模式纯状态机（候选 30 / D-1、D-2）：无副作用、不触碰任务本身，只产出过渡效果 */

export const DESKTOP_ACTIVE_STATUSES = ['running', 'queued', 'waiting'] as const;
export const MAX_UNREAD_ENTRIES = 6;

export function sanitizeDesktopMode(value: unknown): DesktopMode {
  return typeof value === 'string' && (DESKTOP_MODES as readonly string[]).includes(value)
    ? (value as DesktopMode)
    : 'background';
}

export function createDesktopModeState(initialMode?: unknown): DesktopModeState {
  return {
    mode: sanitizeDesktopMode(initialMode),
    pausedByControl: [],
    pendingControlRequest: null,
  };
}

export function isActiveDesktopTask(task: DesktopModeTask): boolean {
  return (DESKTOP_ACTIVE_STATUSES as readonly string[]).includes(task.status);
}

/** 按创建时间升序（无 createdAt 时保持输入顺序） */
function orderTasks(tasks: readonly DesktopModeTask[]): DesktopModeTask[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => {
      const ta = a.task.createdAt ?? a.index;
      const tb = b.task.createdAt ?? b.index;
      return ta === tb ? a.index - b.index : ta - tb;
    })
    .map((item) => item.task);
}

export function transitionDesktopMode(
  state: DesktopModeState,
  nextModeInput: DesktopMode,
  tasks: readonly DesktopModeTask[],
  options: DesktopModeSwitchOptions = {},
): DesktopModeTransition {
  const nextMode = sanitizeDesktopMode(nextModeInput);
  if (nextMode === state.mode) {
    return { state, changed: false, paused: [], resumed: null, manual: [] };
  }
  const ordered = orderTasks(tasks);
  const byId = new Map(ordered.map((task) => [task.id, task]));
  if (nextMode !== 'control') {
    // 切出 control（或任何进入非接管模式）：活跃任务一律暂停并记录为「control 让出」
    const paused = ordered.filter(isActiveDesktopTask).map((task) => task.id);
    const pausedByControl = [...new Set([...state.pausedByControl, ...paused])];
    return {
      state: { mode: nextMode, pausedByControl, pendingControlRequest: null },
      changed: true,
      paused,
      resumed: null,
      manual: [],
    };
  }
  if (options.resume === false) {
    return {
      state: {
        mode: 'control',
        pausedByControl: state.pausedByControl,
        pendingControlRequest: null,
      },
      changed: true,
      paused: [],
      resumed: null,
      manual: [],
    };
  }
  // 切入 control：显式指定或待处理请求任务优先（paused/failed 可恢复），否则最早被让出的 paused 任务
  const preferred = [options.taskId, state.pendingControlRequest?.taskId ?? null];
  let selected: string | null = null;
  for (const candidate of preferred) {
    if (!candidate) continue;
    const status = byId.get(candidate)?.status;
    if (status === 'paused' || status === 'failed') {
      selected = candidate;
      break;
    }
  }
  if (!selected) {
    for (const id of state.pausedByControl) {
      if (byId.get(id)?.status === 'paused') {
        selected = id;
        break;
      }
    }
  }
  const manual = state.pausedByControl.filter(
    (id) => id !== selected && byId.get(id)?.status === 'paused',
  );
  return {
    state: { mode: 'control', pausedByControl: [], pendingControlRequest: null },
    changed: true,
    paused: [],
    resumed: selected,
    manual,
  };
}

/** 请求接管：仅 background 记录请求（只提议，不切模式）；companion/control 拒绝 */
export function requestDesktopControl(
  state: DesktopModeState,
  taskId: string | null = null,
  now = Date.now(),
): RequestControlResult {
  if (state.mode === 'control') return { state, accepted: false, reason: 'already_control' };
  if (state.mode === 'companion') return { state, accepted: false, reason: 'companion_readonly' };
  return {
    state: { ...state, pendingControlRequest: { taskId, at: now } },
    accepted: true,
  };
}

/** companion 不更新电脑任务（agentMode==='chat' 的纯聊天任务除外） */
export function isCompanionTaskUpdateBlocked(
  mode: DesktopMode,
  task: { agentMode?: string },
): boolean {
  return mode === 'companion' && (task.agentMode ?? '') !== 'chat';
}

/** 未确认送达的话合并：保留最新 max 条（550W unread 队列语义） */
export function mergeUnread<T>(
  pending: readonly T[],
  entry: T,
  max: number = MAX_UNREAD_ENTRIES,
): T[] {
  const cap = Number.isFinite(max) && max > 0 ? Math.floor(max) : MAX_UNREAD_ENTRIES;
  const next = [...pending, entry];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** 多条未确认改口合并为上下文 + 最新要求（旧话仅作上下文，不冒充最新指令） */
export function buildUnreadPrompt(
  pending: readonly { text: string }[],
  contextMaxChars = 3600,
): string {
  const latest = pending.at(-1)?.text ?? '';
  if (pending.length <= 1) return latest;
  const context = pending
    .slice(0, -1)
    .map((item) => item.text)
    .join('\n')
    .slice(-contextMaxChars);
  return `先前未确认送达的话（仅作上下文）：\n${context}\n最新要求：\n${latest}`;
}
