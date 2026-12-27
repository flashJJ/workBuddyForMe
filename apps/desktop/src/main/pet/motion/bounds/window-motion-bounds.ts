/** 窗口移动边界归一化辅助（批次 23 从 pet-window-motion-arbiter.ts 外提，守 260 行预警） */
import { PET_EDGE_MARGIN, type Rect } from '../../pet-state';
import { sanitizeContentInsets, type PetContentInsets } from './pet-content-insets';
import type {
  MotionRequestOptions,
  PetMotionWindow,
  PetWindowMotionArbiterDeps,
  WindowMotionRequest,
} from '../pet-motion-contracts';

export interface ActiveMotion {
  request: WindowMotionRequest;
  priority: number;
  options: MotionRequestOptions;
}
export interface PendingWrite {
  win: PetMotionWindow;
  movementId: string;
  windowGeneration: number;
  bounds: Rect;
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function normalizeMotionBounds(
  win: PetMotionWindow,
  requested: Rect,
  crossDisplay: boolean,
  deps: Pick<PetWindowMotionArbiterDeps, 'getFixedSize' | 'getWorkArea'>,
  contentInsets?: PetContentInsets | null,
): Rect | null {
    if (!requested || ![requested.x, requested.y].every(finite)) return null;
    const fixed = deps.getFixedSize();
    const width = fixed && finite(fixed.width) && fixed.width > 0 ? Math.round(fixed.width) : Math.round(requested.width);
    const height = fixed && finite(fixed.height) && fixed.height > 0 ? Math.round(fixed.height) : Math.round(requested.height);
    if (!(width > 0 && height > 0) || !finite(width) || !finite(height)) return null;
    let x = Math.round(requested.x);
    let y = Math.round(requested.y);
    const area = crossDisplay
      ? null : deps.getWorkArea?.(win.getBounds()) ?? null;
    if (area && finite(area.x) && finite(area.y) && area.width > 0 && area.height > 0) {
      // 有可见内容框内缩时：允许透明窗溢出屏幕，只要求可见内容框留在工作区内
      const insets = sanitizeContentInsets(contentInsets, { width, height });
      const minX = area.x + PET_EDGE_MARGIN - insets.left;
      const maxX = area.x + area.width - width - PET_EDGE_MARGIN + insets.right;
      const minY = area.y + PET_EDGE_MARGIN - insets.top;
      const maxY = area.y + area.height - height - PET_EDGE_MARGIN + insets.bottom;
      x = minX > maxX ? minX : Math.min(Math.max(x, minX), maxX);
      y = minY > maxY ? minY : Math.min(Math.max(y, minY), maxY);
    }
    return { x, y, width, height };
}
