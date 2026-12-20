/**
 * 桌宠窗口坐立（v3.0 P1 起；v7.11 Task 2 起窗口跟随改用 WindowAnchorTracker）。
 * - 窗口目标：显式拖拽落点后缓存 HWND + 按需矩形读取 + 低频身份复核（50ms 跟随/500ms 复核），
 *   不再每 125ms 全量枚举窗口；身份可疑/最小化/关闭/失去空间/落后超时立即安全脱离；
 * - 任务栏目标保留既有轻量跟随路径（见 taskbar-sit.ts，不做窗口枚举）；
 * - 坐标全部为 DIP；写窗经注入的仲裁钩子与规范宽高。
 */
import { listWindowEdges, type WindowEdge } from './win32-windows';
import {
  ANCHOR_BUDGET_PROPOSAL,
  type AnchorBudgetProposal,
  type AnchorEdge,
  type DipPoint,
  type MonitorGeometry,
} from './window-anchor-types';
import {
  WindowAnchorTracker,
  resolveAnchorProbeDeps,
  type WindowAnchorDetachReason,
  type WindowAnchorObservation,
  type WindowAnchorSnapshot,
} from './window-anchor';
import { TASKBAR_SIT_FOLLOW_MS, TaskbarSit, type TaskbarTarget } from './taskbar-sit';

export interface SitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PetSitWindow {
  isDestroyed(): boolean;
  getBounds(): SitRect;
  setBounds?(bounds: SitRect): void;
  setPosition(x: number, y: number): void;
}

export interface PetSitDeps {
  /** 桌宠窗固定尺寸（DIP），移动时必须回写，避免透明窗跨 DPI 棘轮变大 */
  getFixedSize: () => { width: number; height: number };
  getWorkArea: (bounds: SitRect) => SitRect | null;
  /** 显示器完整 bounds（判定底部任务栏）；缺省时不做任务栏坐立 */
  getDisplayBounds?: (bounds: SitRect) => SitRect | null;
  /** 可坐窗口列表（DIP）；仅初始拖拽落点枚举使用，跟随 tick 不再全量枚举 */
  listWindows?: () => WindowEdge[];
  /** v7.11 Task 2 注入：按需 HWND 观测 / 矩形读取 / 显示器几何（缺省走生产 Win32+screen 或测试折算） */
  probeWindow?: (hwnd: number) => WindowAnchorObservation | null;
  readWindowRect?: (hwnd: number) => SitRect | null;
  resolveMonitor?: (rectDip: SitRect) => MonitorGeometry | null;
  getOwnPid?: () => number;
  getPetWindowGeneration?: () => number;
  getWindowDisplayId?: (bounds: SitRect) => string;
  /** v7.11 Task 5：暂停矩阵判定（锁屏/全屏/会议等暂停跟随，不新增定时器） */
  shouldPauseAnchor?: () => boolean;
  budget?: AnchorBudgetProposal;
  followIntervalMs?: number;
  identityRecheckMs?: number;
  exclusionZonesDip?: readonly SitRect[];
  onAnchorStateChange?: (snapshot: WindowAnchorSnapshot) => void;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  now?: () => number;
  /** 首次吸附到位 / 跟随稳定后回调（manager 用于持久化位置） */
  onSettle?: (win: PetSitWindow) => void;
  log?: (message: string) => void;
  /** v7.8 Task 4：移动仲裁钩子（不传保持旧 direct 行为） */
  beginMotion?: (win: PetSitWindow) => string | null;
  endMotion?: (movementId: string) => void;
  applyBounds?: (win: PetSitWindow, movementId: string, bounds: SitRect) => boolean;
}

/** 脚底与边缘的最大探测距离（DIP） */
export const SIT_PROBE_PX = 24;
/** 拖拽至少持续多久才允许坐下（防止路过窗口顶边就吸附） */
export const SIT_MIN_DRAG_MS = 1000;
/** 解除吸附后的冷却（ms） */
export const SIT_RELEASE_COOLDOWN_MS = 300;
/** 任务栏跟随刷新间隔（ms）；窗口锚点跟随使用冻结预算 50ms */
export const SIT_FOLLOW_MS = TASKBAR_SIT_FOLLOW_MS;
const SIDE_MARGIN = 8;

interface WindowCandidate {
  handle: number;
  edge: AnchorEdge;
  preferredOffsetDip: DipPoint;
  distance: number;
}

export class PetSitController {
  private dragStartedAt = -1;
  private cooldownUntil = 0;
  private readonly tracker: WindowAnchorTracker;
  private readonly taskbar: TaskbarSit;

  constructor(private readonly deps: PetSitDeps) {
    const fixtures = !deps.probeWindow && deps.listWindows
      ? {
          listWindows: deps.listWindows,
          getWorkArea: (bounds: SitRect) => deps.getWorkArea(bounds),
          getDisplayBounds: (bounds: SitRect) => deps.getDisplayBounds?.(bounds) ?? null,
          ...(deps.getWindowDisplayId ? { getDisplayId: deps.getWindowDisplayId } : {}),
        }
      : {};
    const resolved = resolveAnchorProbeDeps({
      ...(deps.probeWindow ? { probeWindow: deps.probeWindow } : {}),
      ...(deps.readWindowRect ? { readWindowRect: (hwnd) => deps.readWindowRect?.(hwnd) ?? null } : {}),
      ...(deps.resolveMonitor ? { resolveMonitor: deps.resolveMonitor } : {}),
      fixtures,
    });
    this.tracker = new WindowAnchorTracker({
      probeWindow: resolved.probeWindow,
      readRect: resolved.readRect,
      resolveMonitor: resolved.resolveMonitor,
      getFixedSize: deps.getFixedSize,
      ...(deps.getOwnPid ? { getOwnPid: deps.getOwnPid } : {}),
      ...(deps.getPetWindowGeneration ? { getPetWindowGeneration: deps.getPetWindowGeneration } : {}),
      budget: deps.budget ?? ANCHOR_BUDGET_PROPOSAL,
      ...(deps.followIntervalMs ? { followIntervalMs: deps.followIntervalMs } : {}),
      ...(deps.identityRecheckMs ? { identityRecheckMs: deps.identityRecheckMs } : {}),
      ...(deps.exclusionZonesDip ? { exclusionZonesDip: deps.exclusionZonesDip } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.setInterval ? { setInterval: deps.setInterval } : {}),
      ...(deps.clearInterval ? { clearInterval: deps.clearInterval } : {}),
      ...(deps.beginMotion ? { beginMotion: (win) => deps.beginMotion?.(win as PetSitWindow) ?? null } : {}),
      ...(deps.endMotion ? { endMotion: (id) => deps.endMotion?.(id) } : {}),
      ...(deps.applyBounds ? { applyBounds: (win, id, bounds) => deps.applyBounds?.(win as PetSitWindow, id, bounds) ?? false } : {}),
      ...(deps.onSettle ? { onSettle: (win) => deps.onSettle?.(win as PetSitWindow) } : {}),
      ...(deps.onAnchorStateChange ? { onStateChange: deps.onAnchorStateChange } : {}),
      ...(deps.shouldPauseAnchor ? { shouldPause: deps.shouldPauseAnchor } : {}),
      ...(deps.log ? { log: deps.log } : {}),
    });
    this.taskbar = new TaskbarSit({
      getFixedSize: deps.getFixedSize,
      getWorkArea: deps.getWorkArea,
      ...(deps.getDisplayBounds ? { getDisplayBounds: deps.getDisplayBounds } : {}),
      ...(deps.setInterval ? { setInterval: deps.setInterval } : {}),
      ...(deps.clearInterval ? { clearInterval: deps.clearInterval } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.onSettle ? { onSettle: (win) => deps.onSettle?.(win as PetSitWindow) } : {}),
      ...(deps.beginMotion ? { beginMotion: (win) => deps.beginMotion?.(win as PetSitWindow) ?? null } : {}),
      ...(deps.endMotion ? { endMotion: (id) => deps.endMotion?.(id) } : {}),
      ...(deps.applyBounds ? { applyBounds: (win, id, bounds) => deps.applyBounds?.(win as PetSitWindow, id, bounds) ?? false } : {}),
      ...(deps.log ? { log: deps.log } : {}),
    });
  }

  isSitting(): boolean {
    return this.tracker.isActive() || this.taskbar.isSitting();
  }

  /** v7.11 Task 2：当前窗口锚点诊断快照（无标题/正文/路径）。 */
  getAnchorSnapshot(): WindowAnchorSnapshot {
    return this.tracker.getSnapshot();
  }

  pauseAnchor(reason: WindowAnchorDetachReason = 'paused'): boolean { return this.tracker.pause(reason); }
  resumeAnchor(): boolean { return this.tracker.resume(); }

  /** 拖拽开始：解除跟随并进入 0.3s 冷却，同时记录拖拽起点 */
  beginDrag(): void {
    this.stop();
    this.dragStartedAt = this.now();
    this.cooldownUntil = this.now() + SIT_RELEASE_COOLDOWN_MS;
  }

  /** 松手尝试坐边：命中返回 true（调用方跳过抛掷） */
  trySit(win: PetSitWindow): boolean {
    if (this.dragStartedAt < 0 || win.isDestroyed()) return false;
    if (this.now() - this.dragStartedAt < SIT_MIN_DRAG_MS) return false;
    if (this.now() < this.cooldownUntil) return false;
    const bounds = win.getBounds();
    const windowCand = this.findWindowCandidate(bounds);
    const taskbar = this.taskbar.probe(bounds);
    if (windowCand && (!taskbar || windowCand.distance <= taskbar.distance)) {
      const attached = this.tracker.attach({
        win,
        hwnd: windowCand.handle,
        edge: windowCand.edge,
        preferredOffsetDip: windowCand.preferredOffsetDip,
        petWindowGeneration: this.deps.getPetWindowGeneration?.() ?? 0,
      });
      if (attached) {
        this.deps.log?.(`sit anchor edge=${windowCand.edge}`);
        return true;
      }
      if (!taskbar) return false;
    }
    if (!taskbar) return false;
    return this.startTaskbar(win, taskbar);
  }

  /** 停止跟随并清除目标（拖拽/换窗/关闭时调用；已吸附位置保持不动） */
  stop(): void {
    this.tracker.stop();
    this.taskbar.stop();
  }

  private startTaskbar(win: PetSitWindow, target: TaskbarTarget): boolean {
    const started = this.taskbar.start(win as never, target);
    if (started) this.deps.log?.(`sit taskbar edge=${Math.round(target.edgeY)}`);
    return started;
  }

  /** 拖拽落点单次枚举：识别顶框/左侧/右侧邻边候选（之后跟随不再全量枚举）。 */
  private findWindowCandidate(bounds: SitRect): WindowCandidate | null {
    const feet = bounds.y + bounds.height;
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    const petRight = bounds.x + bounds.width;
    let best: WindowCandidate | null = null;
    for (const edge of this.listEdges()) {
      const { rect, handle } = edge;
      const consider = (candidate: WindowCandidate): void => {
        if (!best || candidate.distance < best.distance) best = candidate;
      };
      if (
        centerX >= rect.x + SIDE_MARGIN &&
        centerX <= rect.x + rect.width - SIDE_MARGIN &&
        Math.abs(rect.y - feet) <= SIT_PROBE_PX
      ) {
        consider({
          handle, edge: 'top', distance: Math.abs(rect.y - feet),
          preferredOffsetDip: { x: bounds.x - rect.x, y: 0 },
        });
      }
      if (
        centerY >= rect.y && centerY <= rect.y + rect.height &&
        Math.abs(rect.x - petRight) <= SIT_PROBE_PX
      ) {
        consider({
          handle, edge: 'left', distance: Math.abs(rect.x - petRight),
          preferredOffsetDip: { x: 0, y: bounds.y - rect.y },
        });
      }
      if (
        centerY >= rect.y && centerY <= rect.y + rect.height &&
        Math.abs(rect.x + rect.width - bounds.x) <= SIT_PROBE_PX
      ) {
        consider({
          handle, edge: 'right', distance: Math.abs(rect.x + rect.width - bounds.x),
          preferredOffsetDip: { x: 0, y: bounds.y - rect.y },
        });
      }
    }
    return best;
  }

  private listEdges(): WindowEdge[] {
    return (this.deps.listWindows ?? listWindowEdges)();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
