/**
 * v6.5 M2：私聊窗拖动结束后的四边吸附（纯函数）。
 *
 * 复用桌宠抛掷物理的最近边/吸附坐标，避免两份贴边实现漂移；
 * 只做一次性吸附（无滑行/惯性），以窗口中心点所属工作区为准。
 */
import {
  SNAP_ENTER_PX,
  edgeSnapPosition,
  nearestEdgeWithin,
} from '../pet-throw-physics';
import { PET_EDGE_MARGIN } from '../pet-state';
import type { PetChatWindowLike } from './pet-chat-window-factory';
import type {
  PetChatWindowBounds,
  PetChatWorkArea,
} from './pet-chat-window-state';

/** 拖动结束后的吸附判定延迟（防抖，避免拖动中反复吸附） */
const SNAP_DEBOUNCE_MS = 250;
/** 程序化改矩形后的静默期：期间不再次吸附，防止自我触发 */
const SNAP_GUARD_MS = 400;

export interface PetChatSnapHost {
  window(): PetChatWindowLike | null;
  bounds(): PetChatWindowBounds | null;
  workAreas(): PetChatWorkArea[];
  /** 程序化改矩形（manager 负责重置几何基准） */
  apply(bounds: PetChatWindowBounds): void;
  /** 吸附后立即落盘 */
  persist(): void;
}

/** 拖动结束吸附调度：防抖 + 程序化静默期，本身不做坐标计算 */
export class PetChatWindowSnapper {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastProgrammaticAt = 0;

  constructor(private readonly host: PetChatSnapHost) {}

  /** 程序化改矩形时调用，避免 setBounds 触发的 moved 再次吸附 */
  markProgrammatic(): void {
    this.lastProgrammaticAt = Date.now();
  }

  /** 用户拖动：防抖后尝试一次贴边 */
  schedule(): void {
    if (Date.now() - this.lastProgrammaticAt < SNAP_GUARD_MS) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.snap();
    }, SNAP_DEBOUNCE_MS);
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private snap(): void {
    const win = this.host.window();
    if (!win || win.isDestroyed()) return;
    const base = this.host.bounds();
    if (!base) return;
    const snapped = resolveSnappedPetChatBounds(base, this.host.workAreas());
    if (snapped.x === base.x && snapped.y === base.y) return;
    this.host.apply(snapped);
    this.host.persist();
  }
}

/** 阈值内返回吸附后的矩形；不在任何边缘阈值内原样返回 */
export function resolveSnappedPetChatBounds(
  bounds: PetChatWindowBounds,
  areas: readonly PetChatWorkArea[],
): PetChatWindowBounds {
  if (areas.length === 0) return bounds;
  const area = pickArea(areas, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  const edge = nearestEdgeWithin(bounds, area, SNAP_ENTER_PX);
  if (!edge) return bounds;
  return { ...bounds, ...edgeSnapPosition(bounds, area, edge, PET_EDGE_MARGIN) };
}

/** 中心点所在工作区；中心越出所有屏幕时回落主工作区 */
function pickArea(
  areas: readonly PetChatWorkArea[],
  x: number,
  y: number,
): PetChatWorkArea {
  return (
    areas.find(
      (area) => x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height,
    ) ?? areas[0]!
  );
}
