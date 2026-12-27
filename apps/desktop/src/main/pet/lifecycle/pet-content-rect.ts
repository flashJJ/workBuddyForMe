/**
 * 真机修复：可见 VRM 内容框跟踪（桌宠窗归一化上报 → DIP 内缩）。
 * 非法载荷忽略；null 清空回落整窗夹紧；其余保持最近一次有效值。
 */
import type { PetContentRect } from '@wbfm/shared/pet';
import type { PetContentInsets } from '../motion/bounds/pet-content-insets';

export class PetContentRectTracker {
  private rect: PetContentRect | null = null;

  update(raw: unknown): void {
    if (raw === null) { this.rect = null; return; }
    if (!raw || typeof raw !== 'object') return;
    const r = raw as Record<string, unknown>;
    const values = [r.x, r.y, r.width, r.height];
    if (!values.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return;
    const [x, y, width, height] = values as [number, number, number, number];
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.001 || y + height > 1.001) return;
    this.rect = { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
  }

  reset(): void {
    this.rect = null;
  }

  /** 归一化内容框 → 相对窗口的内缩（DIP）；未上报返回 null（回落整窗夹紧） */
  insets(size: { width: number; height: number }): PetContentInsets | null {
    const r = this.rect;
    if (!r || !(size.width > 0) || !(size.height > 0)) return null;
    return {
      left: r.x * size.width,
      top: r.y * size.height,
      right: (1 - r.x - r.width) * size.width,
      bottom: (1 - r.y - r.height) * size.height,
    };
  }
}
