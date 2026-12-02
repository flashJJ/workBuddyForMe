/**
 * v6.4 M5：私聊窗几何落盘跟踪。
 *
 * Windows 在非整数缩放下会把 frameless 可缩放窗的实测矩形外扩几像素；
 * 这里只跟踪用户拖动/缩放的增量，避免把系统外扩写回文件导致「每开关一次长大一圈」。
 */
import { applyPetChatWindowDelta, type PetChatWindowBounds } from './pet-chat-window-state';

/** 只需要矩形读取能力，便于单测替身 */
export interface PetChatWindowBoundsSource {
  isDestroyed(): boolean;
  getBounds(): PetChatWindowBounds;
}

export class PetChatWindowGeometry {
  private persisted: PetChatWindowBounds | null = null;
  private lastActual: PetChatWindowBounds | null = null;
  private settled = false;

  /** 新窗口：以创建参数为落盘值，实测矩形作为增量基准 */
  start(bounds: PetChatWindowBounds, win: PetChatWindowBoundsSource): void {
    this.persisted = { ...bounds };
    this.lastActual = win.getBounds();
    this.settled = false;
  }

  /** 显示后等系统校正完矩形再校准基准；isCurrent 防止旧窗回调覆盖新窗 */
  markSettled(win: PetChatWindowBoundsSource, isCurrent: () => boolean): void {
    setTimeout(() => {
      if (!isCurrent() || win.isDestroyed()) return;
      this.lastActual = win.getBounds();
      this.settled = true;
    }, 600);
  }

  /** 用户拖动/缩放；返回是否需要落盘 */
  handleChange(win: PetChatWindowBoundsSource): boolean {
    if (!this.settled || !this.lastActual || !this.persisted) return false;
    const actual = win.getBounds();
    this.persisted = applyPetChatWindowDelta(this.persisted, this.lastActual, actual);
    this.lastActual = actual;
    return true;
  }

  /** 当前应落盘的值；没有跟踪值时回落实测矩形 */
  current(win: PetChatWindowBoundsSource): PetChatWindowBounds {
    return this.persisted ?? win.getBounds();
  }

  reset(): void {
    this.persisted = null;
    this.lastActual = null;
    this.settled = false;
  }
}
