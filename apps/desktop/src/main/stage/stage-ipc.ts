/**
 * stage:* IPC 注册（v1.9 M1）。纯注册表，身份校验在 manager：
 * - open：仅主窗可发起（防止舞台窗自开多窗）；
 * - close：主窗与舞台窗自身都可调用（Esc/关闭按钮）；
 * - capture：仅当前舞台窗；
 * - is-open：任意渲染方可查。
 */
import type { IpcEventLike, IpcMainLike } from '../pet/pet-ipc';

interface StageIpcActions {
  isOpen(): boolean;
  /** 舞台窗导航到 /stage?run=、?meeting= 或 ?stage=play（v1.9 M2/M3；v3.1 小剧场） */
  open(target?: { runId?: string; meetingId?: string; theater?: boolean }): Promise<boolean> | boolean;
  close(): Promise<unknown> | unknown;
  /** 舞台窗原生全屏切换，返回切换后的全屏状态 */
  toggleFullscreen(): Promise<boolean> | boolean;
  capture(): Promise<{ saved: boolean; canceled?: boolean }>;
}

interface StageIpcGuards {
  fromMain(sender: unknown): boolean;
  fromStage(sender: unknown): boolean;
}

export function registerStageIpc(ipc: IpcMainLike, actions: StageIpcActions, guards: StageIpcGuards): void {
  ipc.handle('stage:open', (event, target?: unknown) => {
    if (!guards.fromMain(event.sender)) return actions.isOpen();
    // 目标 id 来自渲染层，严格白名单校验，防注入成任意 URL/query
    const raw = (target ?? {}) as { runId?: unknown; meetingId?: unknown; theater?: unknown };
    const clean = (v: unknown): string | undefined =>
      typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v) ? v : undefined;
    const runId = clean(raw.runId);
    const meetingId = clean(raw.meetingId);
    // 观看现场优先；仅显式 theater=true 才进小剧场
    if (runId || meetingId) return actions.open({ runId, meetingId });
    return actions.open(raw.theater === true ? { theater: true } : undefined);
  });
  ipc.handle('stage:close', (event) => {
    if (!guards.fromMain(event.sender) && !guards.fromStage(event.sender)) return undefined;
    return actions.close();
  });
  ipc.handle('stage:toggle-fullscreen', (event) => {
    // 只允许舞台窗自己切全屏；主窗的全屏由窗口菜单/主进程管理
    if (!guards.fromStage(event.sender)) return false;
    return actions.toggleFullscreen();
  });
  ipc.handle('stage:is-open', (event) => {
    if (!guards.fromMain(event.sender) && !guards.fromStage(event.sender)) return false;
    return actions.isOpen();
  });
  ipc.handle('stage:capture', (event) => {
    if (!guards.fromStage(event.sender)) return { saved: false, canceled: true };
    return actions.capture();
  });
}

export type { IpcEventLike, IpcMainLike };
