/**
 * v7.39 三模式状态机与桌面所有权契约（候选 30；借鉴 550W scheduler.js 三模式规则）。
 * - companion（陪伴）不更新电脑任务；background（托管）需显式请求接管；control（接管）独占桌面；
 * - 默认 background；纯状态机不依赖 DB/网络，便于单测与后续执行层硬门控接入。
 */

export const DESKTOP_MODES = ['companion', 'background', 'control'] as const;
export type DesktopMode = (typeof DESKTOP_MODES)[number];

export type DesktopTaskStatus = 'queued' | 'running' | 'paused' | 'stopped' | 'completed' | 'failed' | string;

export interface DesktopModeTask {
  id: string;
  status: DesktopTaskStatus;
  /** 排序用（升序=更早创建）；缺省按输入顺序 */
  createdAt?: number;
  /** 任务模式：'chat' 等；缺省视为电脑任务 */
  agentMode?: string;
}

export interface DesktopControlRequest {
  taskId: string | null;
  at: number;
}

export interface DesktopModeState {
  mode: DesktopMode;
  /** 因切出 control 而被让出暂停的任务 id（最早→最新） */
  pausedByControl: readonly string[];
  /** background 下记录的接管请求；仅提议，不切换模式 */
  pendingControlRequest: DesktopControlRequest | null;
}

export interface DesktopModeSwitchOptions {
  /** 显式指定要恢复的任务（paused/failed 可恢复） */
  taskId?: string | null;
  /** false 时切入 control 不自动恢复（仅切换模式） */
  resume?: boolean;
}

export interface DesktopModeTransition {
  state: DesktopModeState;
  changed: boolean;
  paused: readonly string[];
  resumed: string | null;
  manual: readonly string[];
}

export interface RequestControlResult {
  state: DesktopModeState;
  accepted: boolean;
  reason?: 'already_control' | 'companion_readonly';
}

export interface DesktopModeChangeResult {
  mode: DesktopMode;
  changed: boolean;
  paused: string[];
  resumed: string | null;
  manual: string[];
}

export interface DesktopModeRequestResult {
  accepted: boolean;
  mode: DesktopMode;
  pendingTaskId: string | null;
  reason?: 'already_control' | 'companion_readonly';
}

export interface DesktopModeView {
  mode: DesktopMode;
  pendingControlRequest: DesktopControlRequest | null;
}

/** 控制器只依赖任务运行器的窄端口（按 runId 暂停/恢复，不做全局操作） */
export interface DesktopModeTaskRunnerPort {
  listActiveRuns(): Array<{ id: string; status: string; createdAt?: string; agentMode?: string }>;
  pause(runId: string): boolean;
  resume(runId: string): boolean;
}

export interface DesktopModeController {
  getMode(): DesktopMode;
  getView(): DesktopModeView;
  setMode(mode: DesktopMode, options?: DesktopModeSwitchOptions): DesktopModeChangeResult;
  requestControl(taskId?: string | null): DesktopModeRequestResult;
  canUpdateTask(task: { agentMode?: string }): boolean;
}

export type DesktopModeLanguage = 'zh-CN' | 'en-US';
