/**
 * v7.11 Task 1：窗口锚点类型、资格过滤与预算冻结建议（纯函数，无 Electron/FFI 依赖）。
 * 坐标统一为 Electron DIP；物理像素矩形来自 DWM 扩展边框（优先）或 GetWindowRect。
 */

export type AnchorEdge = 'top' | 'left' | 'right';

export interface DipRect { x: number; y: number; width: number; height: number; }
export interface DipPoint { x: number; y: number; }
export interface PhysicalRect { left: number; top: number; right: number; bottom: number; }

export interface MonitorGeometry {
  displayId: string;
  physicalOrigin: DipPoint;
  dipOrigin: DipPoint;
  scaleFactor: number;
  workAreaDip: DipRect;
  geometryVersion: number;
}

export interface PhysicalWindowSnapshot {
  hwnd: number;
  pid: number;
  processPath?: string;
  visible: boolean;
  minimized: boolean;
  cloaked: boolean;
  toolWindow: boolean;
  noActivate: boolean;
  layered: boolean;
  layeredAlpha?: number;
  /** DWM 扩展边框（物理像素）；优先于 windowRect */
  dwmRect?: PhysicalRect | null;
  /** GetWindowRect 结果（物理像素） */
  windowRect?: PhysicalRect | null;
}

export type WindowExclusionReason =
  | 'not-visible' | 'minimized' | 'cloaked' | 'tool-window' | 'no-activate'
  | 'own-process' | 'low-alpha' | 'undersized' | 'invalid-rect' | 'identity-unverified';

export interface WindowEligibilityContext {
  ownPid: number;
  expectedPid?: number;
  expectedProcessPath?: string;
  minLayeredAlpha?: number;
}

export type WindowEligibility =
  | { eligible: true; rectDip: DipRect }
  | { eligible: false; reason: WindowExclusionReason };

export const ANCHOR_MIN_WIDTH_DIP = 80;
export const ANCHOR_MIN_HEIGHT_DIP = 40;
export const ANCHOR_MIN_LAYERED_ALPHA = 230;
/** 接触段最小可用跨度（DIP）；过窄不生成锚点。 */
export const ANCHOR_MIN_CONTACT_SPAN_DIP = 48;
/** 角色接触点距目标边缘端点的安全边距（DIP）。 */
export const ANCHOR_CONTACT_MARGIN_DIP = 8;

export type AnchorBudgetApproval = 'pending-product-tech-approval' | 'approved-product-tech';

export interface AnchorBudgetProposal {
  readonly contactToleranceDip: number;
  readonly maxCatchUpMs: number;
  readonly maxRetries: number;
  readonly lagThresholdDip: number;
  readonly minTopSpaceDip: number;
  readonly followIntervalMs: number;
  readonly resource: {
    readonly cpuDeltaPpMax: number;
    readonly gpu3dDeltaPpMax: number;
    readonly frameIntervalP95MsMax: number;
    readonly heapDeltaMbMax: number;
    readonly timerCountMax: number;
    readonly setBoundsRateHzMax: number;
  };
  readonly approval: AnchorBudgetApproval;
  readonly approvedAt?: string;
  readonly approvalNote?: string;
}

/**
 * V711-R0-4：在候选结果揭晓前冻结的建议值；阈值未因结果调整。
 * 资源上限沿用 v7.8 freeze-2026-12-17 的移动预算（CPU +8pp、GPU 3D +5pp、帧间隔 P95≤45ms、
 * heap ≤+48MB）；setBounds 频率上限为 v7.11 窗边跟随新增建议。
 * 2026-12-20 用户决策弹框批准冻结建议值（approval=approved-product-tech）。
 */
export const ANCHOR_BUDGET_PROPOSAL: AnchorBudgetProposal = Object.freeze({
  contactToleranceDip: 8,
  maxCatchUpMs: 500,
  maxRetries: 2,
  lagThresholdDip: 32,
  minTopSpaceDip: 4,
  followIntervalMs: 50,
  resource: Object.freeze({
    cpuDeltaPpMax: 8,
    gpu3dDeltaPpMax: 5,
    frameIntervalP95MsMax: 45,
    heapDeltaMbMax: 48,
    timerCountMax: 2,
    setBoundsRateHzMax: 20,
  }),
  approval: 'approved-product-tech',
  approvedAt: '2026-12-20',
  approvalNote: '用户 2026-12-20 决策弹框批准冻结建议值；阈值未改动',
});

export function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validPhysicalRect(rect: PhysicalRect | null | undefined): rect is PhysicalRect {
  return Boolean(rect) && finite(rect!.left) && finite(rect!.top) && finite(rect!.right) &&
    finite(rect!.bottom) && rect!.right > rect!.left && rect!.bottom > rect!.top;
}

export function validDipRect(rect: DipRect | null | undefined): rect is DipRect {
  return Boolean(rect) && finite(rect!.x) && finite(rect!.y) && finite(rect!.width) &&
    finite(rect!.height) && rect!.width > 0 && rect!.height > 0;
}

export function physicalPointToDip(point: DipPoint, monitor: MonitorGeometry): DipPoint {
  return {
    x: monitor.dipOrigin.x + (point.x - monitor.physicalOrigin.x) / monitor.scaleFactor,
    y: monitor.dipOrigin.y + (point.y - monitor.physicalOrigin.y) / monitor.scaleFactor,
  };
}

/** DWM 扩展边框优先（去掉不可见缩放边），失败回落 GetWindowRect；异常/非有限矩形返回 null。 */
export function normalizeWindowRect(
  snapshot: Pick<PhysicalWindowSnapshot, 'dwmRect' | 'windowRect'>,
  monitor: MonitorGeometry,
): DipRect | null {
  if (!finite(monitor.scaleFactor) || monitor.scaleFactor <= 0) return null;
  const raw = validPhysicalRect(snapshot.dwmRect)
    ? snapshot.dwmRect
    : validPhysicalRect(snapshot.windowRect) ? snapshot.windowRect : null;
  if (!raw) return null;
  const tl = physicalPointToDip({ x: raw.left, y: raw.top }, monitor);
  const br = physicalPointToDip({ x: raw.right, y: raw.bottom }, monitor);
  const rect = {
    x: Math.min(tl.x, br.x),
    y: Math.min(tl.y, br.y),
    width: Math.abs(br.x - tl.x),
    height: Math.abs(br.y - tl.y),
  };
  return validDipRect(rect) ? rect : null;
}

export function evaluateWindowEligibility(
  snapshot: PhysicalWindowSnapshot,
  monitor: MonitorGeometry,
  context: WindowEligibilityContext,
): WindowEligibility {
  if (!snapshot.visible) return { eligible: false, reason: 'not-visible' };
  if (snapshot.minimized) return { eligible: false, reason: 'minimized' };
  if (snapshot.toolWindow) return { eligible: false, reason: 'tool-window' };
  if (snapshot.noActivate) return { eligible: false, reason: 'no-activate' };
  if (snapshot.cloaked) return { eligible: false, reason: 'cloaked' };
  if (snapshot.pid === context.ownPid) return { eligible: false, reason: 'own-process' };
  if (context.expectedPid !== undefined && snapshot.pid !== context.expectedPid) {
    return { eligible: false, reason: 'identity-unverified' };
  }
  if (context.expectedProcessPath !== undefined &&
      (!snapshot.processPath || snapshot.processPath !== context.expectedProcessPath)) {
    return { eligible: false, reason: 'identity-unverified' };
  }
  if (snapshot.layered && snapshot.layeredAlpha !== undefined &&
      snapshot.layeredAlpha < (context.minLayeredAlpha ?? ANCHOR_MIN_LAYERED_ALPHA)) {
    return { eligible: false, reason: 'low-alpha' };
  }
  const rectDip = normalizeWindowRect(snapshot, monitor);
  if (!rectDip) return { eligible: false, reason: 'invalid-rect' };
  if (rectDip.width < ANCHOR_MIN_WIDTH_DIP || rectDip.height < ANCHOR_MIN_HEIGHT_DIP) {
    return { eligible: false, reason: 'undersized' };
  }
  return { eligible: true, rectDip };
}
