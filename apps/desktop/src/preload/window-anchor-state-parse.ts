/**
 * v7.11 Task 3：preload 内联严格校验窗口锚点/转场状态（不引 shared 运行时，避免 bundle 拉入 zod）。
 * 拒绝未知键/状态/原因/边缘、非有限数值、缺失或非法 generation；非法载荷整条丢弃。
 */
const STATUSES = ['idle', 'attached', 'paused', 'transitioning', 'detached'] as const;
const EDGES = ['top', 'left', 'right'] as const;
const REASONS = [
  'stopped', 'paused', 'replaced', 'window-closed', 'window-generation-change',
  'identity-unverified', 'window-hidden', 'window-minimized', 'window-cloaked',
  'window-invalid', 'rect-invalid', 'read-failed', 'monitor-changed', 'no-legal-bounds',
  'lag-exceeded', 'catch-up-timeout', 'write-failed', 'motion-denied', 'user-takeover',
  'transition-unreachable', 'display-changed', 'target-expired',
] as const;
const KEYS = new Set([
  'status', 'reason', 'edge', 'contact', 'actualSpeedDip', 'targetSpeedDip',
  'movementId', 'petWindowGeneration', 'anchorGeneration', 'timestamp', 'paused',
]);
const MAX_SPEED = 6000;

export interface PreloadWindowAnchorContact {
  offsetX: number;
  offsetY: number;
  contactToleranceDip: number;
}

export interface PreloadWindowAnchorStateEvent {
  status: (typeof STATUSES)[number];
  reason: (typeof REASONS)[number] | null;
  edge: (typeof EDGES)[number] | null;
  contact: PreloadWindowAnchorContact | null;
  actualSpeedDip: number;
  targetSpeedDip: number;
  movementId: string | null;
  petWindowGeneration: number;
  anchorGeneration: number;
  timestamp: number;
  paused?: true;
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const generation = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

export function parseWindowAnchorStatePayload(raw: unknown): PreloadWindowAnchorStateEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some((key) => !KEYS.has(key))) return null;
  if (typeof r.status !== 'string' || !(STATUSES as readonly string[]).includes(r.status)) return null;
  const status = r.status as PreloadWindowAnchorStateEvent['status'];
  if (r.reason !== null && r.reason !== undefined &&
      (typeof r.reason !== 'string' || !(REASONS as readonly string[]).includes(r.reason))) return null;
  const reason = (r.reason ?? null) as PreloadWindowAnchorStateEvent['reason'];
  if (r.edge !== null && r.edge !== undefined &&
      (typeof r.edge !== 'string' || !(EDGES as readonly string[]).includes(r.edge))) return null;
  const edge = (r.edge ?? null) as PreloadWindowAnchorStateEvent['edge'];
  let contact: PreloadWindowAnchorContact | null = null;
  if (r.contact !== null && r.contact !== undefined) {
    if (typeof r.contact !== 'object' || Array.isArray(r.contact)) return null;
    const c = r.contact as Record<string, unknown>;
    if (Object.keys(c).some((key) => key !== 'offsetX' && key !== 'offsetY' && key !== 'contactToleranceDip')) {
      return null;
    }
    if (!finite(c.offsetX) || !finite(c.offsetY) || !finite(c.contactToleranceDip)) return null;
    if (c.contactToleranceDip < 0 || c.contactToleranceDip > 64) return null;
    contact = { offsetX: c.offsetX, offsetY: c.offsetY, contactToleranceDip: c.contactToleranceDip };
  }
  if (!finite(r.actualSpeedDip) || r.actualSpeedDip < 0 || r.actualSpeedDip > MAX_SPEED) return null;
  if (!finite(r.targetSpeedDip) || r.targetSpeedDip < 0 || r.targetSpeedDip > MAX_SPEED) return null;
  if (r.movementId !== null && r.movementId !== undefined &&
      (typeof r.movementId !== 'string' || !r.movementId.trim() || r.movementId.length > 120)) return null;
  if (!generation(r.petWindowGeneration) || !generation(r.anchorGeneration)) return null;
  if (!finite(r.timestamp) || r.timestamp < 0) return null;
  if (r.paused !== undefined && r.paused !== true) return null;
  const active = status === 'attached' || status === 'transitioning';
  if (active && (!edge || !contact || reason !== null || r.anchorGeneration === 0)) return null;
  if (status === 'detached' && reason === null) return null;
  return {
    status,
    reason,
    edge,
    contact,
    actualSpeedDip: r.actualSpeedDip,
    targetSpeedDip: r.targetSpeedDip,
    movementId: typeof r.movementId === 'string' ? r.movementId : null,
    petWindowGeneration: r.petWindowGeneration,
    anchorGeneration: r.anchorGeneration,
    timestamp: r.timestamp,
    ...(r.paused === true ? { paused: true as const } : {}),
  };
}
