/**
 * v7.11 Task 3：明确空间转场规划（纯函数，无 Electron/FFI 依赖）。
 * 规则：优先同屏水平到达底部/安全点后“重定位”到目标锚点，垂直位移不伪装成行走；
 * 跨屏/跨显示原点使用短暂淡出后重定位（仅当调用方声明可淡出）；不可达/目标失效返回 cancelled/safe-stop。
 */
import type { AnchorEdge, DipPoint, DipRect, MonitorGeometry } from '../window-anchor-types';

export type EdgeTransitionCancelReason =
  | 'invalid-input' | 'target-unavailable' | 'display-changed' | 'target-expired'
  | 'path-unreachable' | 'fade-unavailable' | 'user-takeover';

export interface EdgeTransitionPlanInput {
  currentBounds: DipRect;
  petSize: { width: number; height: number };
  /** 目标锚点落点（角色左上角 DIP）与边缘/显示身份 */
  target: {
    petRectDip: DipRect;
    edge: AnchorEdge;
    displayId: string;
    geometryVersion: number;
  };
  currentDisplayId: string;
  currentGeometryVersion?: number;
  monitor: MonitorGeometry;
  canFade?: boolean;
  /** 已批准安全边距（默认 8 DIP） */
  edgeMarginDip?: number;
  /** 目标窗口/锚点仍有效；false 或过期立即取消 */
  targetValid?: boolean;
  targetExpired?: boolean;
}

export interface EdgeTransitionStep {
  kind: 'walk-horizontal' | 'reposition';
  to: DipPoint;
  /** reposition 之所以不是行走：垂直重定位步骤不携带步态方向 */
  walkDirection: -1 | 0 | 1;
  usesFade: boolean;
}

export interface EdgeTransitionPlan {
  status: 'planned' | 'cancelled';
  reason: EdgeTransitionCancelReason | null;
  mode: 'bottom-safe-point' | 'fade-reposition' | 'none';
  steps: EdgeTransitionStep[];
  targetEdge: AnchorEdge | null;
  targetPetRect: DipRect | null;
}

const DEFAULT_EDGE_MARGIN_DIP = 8;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validRect(rect: DipRect | null | undefined): rect is DipRect {
  return Boolean(rect) && finite(rect!.x) && finite(rect!.y) &&
    finite(rect!.width) && finite(rect!.height) && rect!.width > 0 && rect!.height > 0;
}

function clamp(value: number, min: number, max: number): number {
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

function cancelled(reason: EdgeTransitionCancelReason): EdgeTransitionPlan {
  return { status: 'cancelled', reason, mode: 'none', steps: [], targetEdge: null, targetPetRect: null };
}

/**
 * 生成转场步骤：
 * 1) 同屏且按钮工作区内：先从当前位置水平移动到目标 x 所在“底部/安全点”（当前 y 保持不变），
 *    再以 reposition 重定位到目标锚点（不生成垂直行走）；
 * 2) 跨显示/显示原点变化或路径不可达：仅 canFade=true 时生成 fade-reposition（先重定位再淡入），
 *    否则取消并留在当前合法位置；
 * 3) 目标失效/过期/输入非法：cancelled。
 */
export function planWindowEdgeTransition(input: EdgeTransitionPlanInput): EdgeTransitionPlan {
  if (!input || typeof input !== 'object') return cancelled('invalid-input');
  if (input.targetExpired === true) return cancelled('target-expired');
  if (input.targetValid === false) return cancelled('target-unavailable');
  const { currentBounds, petSize, target, monitor } = input;
  if (!validRect(currentBounds) || !validRect({ x: 0, y: 0, ...petSize }) ||
      !validRect(target?.petRectDip) || !validRect(monitor.workAreaDip) ||
      !finite(monitor.scaleFactor) || monitor.scaleFactor <= 0 ||
      !['top', 'left', 'right'].includes(target.edge) ||
      !finite(target.geometryVersion)) {
    return cancelled('invalid-input');
  }
  if (target.displayId !== input.currentDisplayId ||
      (input.currentGeometryVersion !== undefined &&
        target.geometryVersion !== input.currentGeometryVersion)) {
    if (input.canFade) {
      return {
        status: 'planned',
        reason: null,
        mode: 'fade-reposition',
        steps: [{
          kind: 'reposition',
          to: { x: target.petRectDip.x, y: target.petRectDip.y },
          walkDirection: 0,
          usesFade: true,
        }],
        targetEdge: target.edge,
        targetPetRect: { ...target.petRectDip },
      };
    }
    return cancelled('display-changed');
  }
  const margin = finite(input.edgeMarginDip) ? Math.max(0, input.edgeMarginDip) : DEFAULT_EDGE_MARGIN_DIP;
  const work = monitor.workAreaDip;
  const minX = work.x + margin;
  const minY = work.y + margin;
  const maxX = work.x + work.width - petSize.width - margin;
  const maxY = work.y + work.height - petSize.height - margin;
  if (maxX < minX || maxY < minY) return cancelled('path-unreachable');
  const targetPoint = {
    x: clamp(target.petRectDip.x, minX, maxX),
    y: clamp(target.petRectDip.y, minY, maxY),
  };
  if (Math.abs(targetPoint.x - target.petRectDip.x) > 0.5 ||
      Math.abs(targetPoint.y - target.petRectDip.y) > 0.5) {
    // 目标落点超出当前工作区安全域（显示器原点/工作区改变）：视为不可达
    return cancelled('path-unreachable');
  }
  const currentX = clamp(currentBounds.x, minX, maxX);
  const currentY = clamp(currentBounds.y, minY, maxY);
  const dx = targetPoint.x - currentX;
  const walkDirection: -1 | 0 | 1 = Math.abs(dx) <= 1 ? 0 : (dx > 0 ? 1 : -1);
  return {
    status: 'planned',
    reason: null,
    mode: 'bottom-safe-point',
    steps: [
      { kind: 'walk-horizontal', to: { x: targetPoint.x, y: currentY }, walkDirection, usesFade: false },
      { kind: 'reposition', to: targetPoint, walkDirection: 0, usesFade: false },
    ],
    targetEdge: target.edge,
    targetPetRect: { ...target.petRectDip },
  };
}
