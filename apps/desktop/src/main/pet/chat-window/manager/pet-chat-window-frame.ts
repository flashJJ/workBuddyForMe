/**
 * v6.5 M2：私聊窗几何跟踪与贴边吸附（从 pet-chat-window-manager 拆出守行数门禁）。
 * 只处理用户拖动/缩放增量与程序化改矩形，不改窗口生命周期与驻留状态。
 */
import { PetChatWindowGeometry } from '../pet-chat-window-geometry';
import { PetChatWindowSnapper } from '../pet-chat-window-snap';
import type { PetChatWindowLike } from '../pet-chat-window-factory';
import type { PetChatWindowBounds, PetChatWorkArea } from '../pet-chat-window-state';

/** 几何跟踪宿主：窗口访问、工作区、驻留落盘与退出标记 */
export interface PetChatWindowFrameHost {
  window: () => PetChatWindowLike | null;
  workAreas: () => PetChatWorkArea[];
  persist: () => void;
  isQuitting: () => boolean;
}

export class PetChatWindowFrame {
  private readonly geometry = new PetChatWindowGeometry();
  private readonly snapper: PetChatWindowSnapper;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** 窗口关闭时状态快照的坐标回退（最近一次创建/落盘值） */
  private lastBounds: PetChatWindowBounds | null = null;

  constructor(private readonly host: PetChatWindowFrameHost) {
    this.snapper = new PetChatWindowSnapper({
      window: () => this.host.window(),
      bounds: () => this.currentBounds(),
      workAreas: () => this.host.workAreas(),
      apply: (bounds) => this.applyBounds(bounds),
      persist: () => this.host.persist(),
    });
  }

  /** 新窗口：以创建参数为落盘值，实测矩形作为增量基准 */
  track(bounds: PetChatWindowBounds, win: PetChatWindowLike): void {
    this.lastBounds = bounds;
    this.geometry.start(bounds, win);
  }

  /** 显示后等系统校正完矩形再校准基准；旧窗/退出回调不生效 */
  markSettled(win: PetChatWindowLike): void {
    this.geometry.markSettled(win, () => this.host.window() === win && !this.host.isQuitting());
  }

  /** 用户拖动：增量落盘 + 拖动结束后尝试贴边 */
  handleMove(win: PetChatWindowLike): void {
    if (!this.handleGeometryChange(win)) return;
    this.snapper.schedule();
  }

  /** 用户缩放：只增量落盘，不做贴边（贴边只判定拖动结束） */
  handleGeometryChange(win: PetChatWindowLike): boolean {
    if (this.host.window() !== win || this.host.isQuitting() || !this.geometry.handleChange(win)) {
      return false;
    }
    this.scheduleSave();
    return true;
  }

  /** 程序化改矩形：重置几何基准，避免系统外扩被当成用户增量写回 */
  applyBounds(bounds: PetChatWindowBounds): void {
    this.lastBounds = bounds;
    const win = this.host.window();
    if (!win || win.isDestroyed()) return;
    this.snapper.markProgrammatic();
    win.setBounds(bounds);
    this.geometry.start(bounds, win);
  }

  currentBounds(): PetChatWindowBounds | null {
    const win = this.host.window();
    if (!win || win.isDestroyed()) return this.lastBounds;
    const bounds = this.geometry.current(win);
    const finite = [bounds.x, bounds.y, bounds.width, bounds.height].every((value) =>
      Number.isFinite(value),
    );
    return finite ? bounds : this.lastBounds;
  }

  reset(): void {
    this.geometry.reset();
    this.clearTimers();
  }

  clearTimers(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.snapper.cancel();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.host.persist();
    }, 400);
  }
}
