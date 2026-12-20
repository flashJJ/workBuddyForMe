/**
 * v7.11 Task 3：桌宠窗口边缘锚点/转场状态（main → pet 只读事件）契约、严格校验与幂等归约。
 * 无运行时依赖；拒绝未知状态/非法枚举/非有限数值/缺失或非法 generation；旧窗口代际与旧锚点/移动事件不得覆盖新状态。
 */
export const PET_WINDOW_ANCHOR_STATE_CHANNEL = 'pet:window-anchor-state';
export const PET_WINDOW_ANCHOR_MAX_SPEED_DIP = 6000;
export const PET_WINDOW_ANCHOR_STALE_MS = 1500;

export const PET_WINDOW_ANCHOR_STATUSES = ['idle', 'attached', 'paused', 'transitioning', 'detached'] as const;
export type PetWindowAnchorStatus = (typeof PET_WINDOW_ANCHOR_STATUSES)[number];

export const PET_WINDOW_ANCHOR_EDGES = ['top', 'left', 'right'] as const;
export type PetWindowAnchorEdge = (typeof PET_WINDOW_ANCHOR_EDGES)[number];

export const PET_WINDOW_ANCHOR_REASONS = [
  'stopped', 'paused', 'replaced', 'window-closed', 'window-generation-change',
  'identity-unverified', 'window-hidden', 'window-minimized', 'window-cloaked',
  'window-invalid', 'rect-invalid', 'read-failed', 'monitor-changed', 'no-legal-bounds',
  'lag-exceeded', 'catch-up-timeout', 'write-failed', 'motion-denied', 'user-takeover',
  'transition-unreachable', 'display-changed', 'target-expired',
] as const;
export type PetWindowAnchorReason = (typeof PET_WINDOW_ANCHOR_REASONS)[number];

export interface PetWindowAnchorContact {
  offsetX: number;
  offsetY: number;
  contactToleranceDip: number;
}

export interface PetWindowAnchorStateEvent {
  status: PetWindowAnchorStatus;
  reason: PetWindowAnchorReason | null;
  edge: PetWindowAnchorEdge | null;
  contact: PetWindowAnchorContact | null;
  actualSpeedDip: number;
  targetSpeedDip: number;
  movementId: string | null;
  petWindowGeneration: number;
  anchorGeneration: number;
  timestamp: number;
  paused?: true;
}

export interface PetWindowAnchorState extends PetWindowAnchorStateEvent {
  receivedAt: number;
}

const EVENT_KEYS = new Set([
  'status', 'reason', 'edge', 'contact', 'actualSpeedDip', 'targetSpeedDip',
  'movementId', 'petWindowGeneration', 'anchorGeneration', 'timestamp', 'paused',
]);
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const generation = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

function parseContact(raw: unknown): PetWindowAnchorContact | null | 'invalid' {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid';
  const c = raw as Record<string, unknown>;
  if (Object.keys(c).some((key) => key !== 'offsetX' && key !== 'offsetY' && key !== 'contactToleranceDip')) {
    return 'invalid';
  }
  if (!finite(c.offsetX) || !finite(c.offsetY) || !finite(c.contactToleranceDip)) return 'invalid';
  if (c.contactToleranceDip < 0 || c.contactToleranceDip > 64) return 'invalid';
  return { offsetX: c.offsetX, offsetY: c.offsetY, contactToleranceDip: c.contactToleranceDip };
}

/** 严格校验外部载荷；未知键/状态/原因/边缘、非有限数值、缺失或非法 generation 一律返回 null。 */
export function parsePetWindowAnchorStateEvent(raw: unknown): PetWindowAnchorStateEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some((key) => !EVENT_KEYS.has(key))) return null;
  if (typeof r.status !== 'string' ||
      !(PET_WINDOW_ANCHOR_STATUSES as readonly string[]).includes(r.status)) return null;
  const status = r.status as PetWindowAnchorStatus;
  if (r.reason !== null && r.reason !== undefined &&
      (typeof r.reason !== 'string' ||
        !(PET_WINDOW_ANCHOR_REASONS as readonly string[]).includes(r.reason))) return null;
  const reason = (r.reason ?? null) as PetWindowAnchorReason | null;
  if (r.edge !== null && r.edge !== undefined &&
      (typeof r.edge !== 'string' ||
        !(PET_WINDOW_ANCHOR_EDGES as readonly string[]).includes(r.edge))) return null;
  const edge = (r.edge ?? null) as PetWindowAnchorEdge | null;
  const contact = parseContact(r.contact);
  if (contact === 'invalid') return null;
  if (!finite(r.actualSpeedDip) || r.actualSpeedDip < 0 ||
      r.actualSpeedDip > PET_WINDOW_ANCHOR_MAX_SPEED_DIP) return null;
  if (!finite(r.targetSpeedDip) || r.targetSpeedDip < 0 ||
      r.targetSpeedDip > PET_WINDOW_ANCHOR_MAX_SPEED_DIP) return null;
  if (r.movementId !== null && r.movementId !== undefined &&
      (typeof r.movementId !== 'string' || !r.movementId.trim() || r.movementId.length > 120)) {
    return null;
  }
  const movementId = (r.movementId ?? null) as string | null;
  if (!generation(r.petWindowGeneration) || !generation(r.anchorGeneration)) return null;
  if (!finite(r.timestamp) || r.timestamp < 0) return null;
  if (r.paused !== undefined && r.paused !== true) return null;
  const active = status === 'attached' || status === 'transitioning';
  if (active) {
    if (!edge || !contact || reason !== null || r.anchorGeneration === 0) return null;
  }
  if (status === 'detached' && reason === null) return null;
  return {
    status,
    reason,
    edge,
    contact,
    actualSpeedDip: r.actualSpeedDip,
    targetSpeedDip: r.targetSpeedDip,
    movementId,
    petWindowGeneration: r.petWindowGeneration,
    anchorGeneration: r.anchorGeneration,
    timestamp: r.timestamp,
    ...(r.paused === true ? { paused: true as const } : {}),
  };
}

export function createIdleWindowAnchorState(generation = 0): PetWindowAnchorState {
  return {
    status: 'idle',
    reason: null,
    edge: null,
    contact: null,
    actualSpeedDip: 0,
    targetSpeedDip: 0,
    movementId: null,
    petWindowGeneration: generation,
    anchorGeneration: 0,
    timestamp: 0,
    receivedAt: 0,
  };
}

/**
 * 幂等归约：
 * - 旧 petWindowGeneration / 旧 anchorGeneration / 同代际旧时间戳 / 旧 movementId 非新转场事件一律拒绝；
 * - 重复事件幂等返回 true；新一代窗口/新锚点可重置状态；
 * - 活跃状态超时未更新（主进程停止/窗口关闭）自动安全归 idle。
 */
export class PetWindowAnchorStateTracker {
  private state: PetWindowAnchorState;
  private readonly staleMs: number;

  constructor(options: { staleMs?: number; generation?: number } = {}) {
    this.staleMs = Math.max(1, options.staleMs ?? PET_WINDOW_ANCHOR_STALE_MS);
    this.state = createIdleWindowAnchorState(options.generation ?? 0);
  }

  get current(): PetWindowAnchorState { return this.state; }

  apply(raw: unknown, receivedAt: number): boolean {
    const event = parsePetWindowAnchorStateEvent(raw);
    if (!event || !finite(receivedAt)) return false;
    const current = this.state;
    if (event.petWindowGeneration < current.petWindowGeneration) return false;
    if (event.petWindowGeneration === current.petWindowGeneration) {
      if (event.anchorGeneration < current.anchorGeneration) return false;
      if (event.anchorGeneration === current.anchorGeneration) {
        if (event.timestamp < current.timestamp) return false;
        if (
          current.movementId &&
          event.movementId &&
          current.movementId !== event.movementId &&
          event.status !== 'transitioning'
        ) {
          return false;
        }
      }
    }
    this.state = { ...event, receivedAt };
    return true;
  }

  read(now: number): PetWindowAnchorState {
    const active = this.state.status === 'attached' || this.state.status === 'transitioning';
    if (active && finite(now) && now - this.state.receivedAt > this.staleMs) {
      const generation = this.state.petWindowGeneration;
      this.state = { ...createIdleWindowAnchorState(generation), timestamp: now, receivedAt: now };
    }
    return this.state;
  }

  reset(now = 0): void {
    this.state = { ...createIdleWindowAnchorState(this.state.petWindowGeneration), receivedAt: now };
  }
}
