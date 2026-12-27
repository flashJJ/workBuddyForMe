/**
 * v7.8 Task 5：桌宠漫游移动状态（main → pet 只读事件）契约、校验与幂等归约。
 * 纯逻辑，无运行时依赖；非法载荷丢弃，旧 generation / 旧 movementId 不影响新状态。
 */
export const PET_ROAMING_MOTION_CHANNEL = 'pet:roaming-motion';
export const PET_ROAMING_MOTION_MAX_SPEED_DIP = 400;
export const PET_ROAMING_MOTION_STALE_MS = 180;
/**
 * 真机修复：起走/折返转身等待期（主进程 700ms 不写窗、无实测速度）内保持 turning，
 * 避免渲染层提前归 idle 中断转身。Windows 定时器粒度使 22×34ms 实际约 1.0s，留足余量。
 */
export const PET_ROAMING_MOTION_TURN_HOLD_MS = 1500;

export type PetRoamingMotionKind = 'idle' | 'start' | 'walk' | 'turn' | 'stop';
export interface PetRoamingMotionBounds { x: number; y: number; width: number; height: number }
export interface PetRoamingMotionEvent {
  kind: PetRoamingMotionKind;
  movementId: string | null;
  windowGeneration: number;
  direction: -1 | 0 | 1;
  actualSpeedDip: number;
  targetSpeedDip: number;
  timestamp: number;
  paused?: boolean;
  bounds?: PetRoamingMotionBounds | null;
}
export interface PetRoamingMotionState {
  kind: PetRoamingMotionKind;
  active: boolean;
  moving: boolean;
  /** 预转身阶段：start/turn 已到达但窗口尚未位移（actualSpeed=0），渲染层需立即播放原地转身 */
  turning?: boolean;
  paused: boolean;
  movementId: string | null;
  windowGeneration: number;
  direction: -1 | 0 | 1;
  actualSpeedDip: number;
  targetSpeedDip: number;
  bounds: PetRoamingMotionBounds | null;
  timestamp: number;
  receivedAt: number;
}

const KINDS: PetRoamingMotionKind[] = ['idle', 'start', 'walk', 'turn', 'stop'];
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function validBounds(raw: unknown): PetRoamingMotionBounds | null | 'invalid' {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') return 'invalid';
  const b = raw as Record<string, unknown>;
  if (![b.x, b.y, b.width, b.height].every(finite)) return 'invalid';
  if ((b.width as number) <= 0 || (b.height as number) <= 0) return 'invalid';
  return { x: b.x as number, y: b.y as number, width: b.width as number, height: b.height as number };
}

/** 严格校验：未知状态、非法速度/方向/generation/时间戳或越界 bounds 返回 null。 */
export function parsePetRoamingMotionEvent(raw: unknown): PetRoamingMotionEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.kind !== 'string' || !(KINDS as string[]).includes(record.kind)) return null;
  if (record.movementId !== null && record.movementId !== undefined &&
      (typeof record.movementId !== 'string' || !record.movementId.trim())) return null;
  if (!Number.isInteger(record.windowGeneration) || (record.windowGeneration as number) < 0) return null;
  if (record.direction !== -1 && record.direction !== 0 && record.direction !== 1) return null;
  if (!finite(record.actualSpeedDip) || record.actualSpeedDip < 0 ||
      record.actualSpeedDip > PET_ROAMING_MOTION_MAX_SPEED_DIP) return null;
  if (!finite(record.targetSpeedDip) || record.targetSpeedDip < 0 ||
      record.targetSpeedDip > PET_ROAMING_MOTION_MAX_SPEED_DIP) return null;
  if (!finite(record.timestamp) || record.timestamp < 0) return null;
  if (record.paused !== undefined && typeof record.paused !== 'boolean') return null;
  const bounds = validBounds(record.bounds);
  if (bounds === 'invalid') return null;
  return {
    kind: record.kind as PetRoamingMotionKind,
    movementId: typeof record.movementId === 'string' ? record.movementId : null,
    windowGeneration: record.windowGeneration as number,
    direction: record.direction as -1 | 0 | 1,
    actualSpeedDip: record.actualSpeedDip,
    targetSpeedDip: record.targetSpeedDip,
    timestamp: record.timestamp,
    ...(record.paused === true ? { paused: true } : {}),
    bounds,
  };
}

export function createIdleRoamingMotionState(generation = 0): PetRoamingMotionState {
  return {
    kind: 'idle', active: false, moving: false, paused: false, movementId: null,
    windowGeneration: generation, direction: 0, actualSpeedDip: 0, targetSpeedDip: 0,
    bounds: null, timestamp: 0, receivedAt: 0,
  };
}

/**
 * 幂等归约：同 movementId 的重复 start/update/stop 忽略/合并；旧 generation 与旧 movementId
 * 的 walk/turn/stop 不得覆盖新角色；moving 只认实际速度（bounds 实测）而非仅目标速度。
 */
export class PetRoamingMotionTracker {
  private state: PetRoamingMotionState;
  private readonly staleMs: number;

  constructor(options: { staleMs?: number; generation?: number } = {}) {
    this.staleMs = Math.max(1, options.staleMs ?? PET_ROAMING_MOTION_STALE_MS);
    this.state = createIdleRoamingMotionState(options.generation ?? 0);
  }

  get current(): PetRoamingMotionState { return this.state; }

  apply(raw: unknown, receivedAt: number): boolean {
    const event = parsePetRoamingMotionEvent(raw);
    if (!event || !finite(receivedAt)) return false;
    const current = this.state;
    if (event.windowGeneration < current.windowGeneration) return false;
    const newGeneration = event.windowGeneration > current.windowGeneration;
    if (!newGeneration && current.movementId && event.movementId && event.movementId !== current.movementId) {
      // 旧 movementId 的更新/停止不得影响当前角色；只有新 movementId 的 start 可切换
      if (event.kind !== 'start') return false;
    }
    if (event.kind === 'idle' || event.kind === 'stop') {
      if (event.movementId && current.movementId && event.movementId !== current.movementId) return false;
      this.state = {
        ...createIdleRoamingMotionState(event.windowGeneration),
        kind: event.kind, movementId: event.movementId ?? current.movementId,
        windowGeneration: event.windowGeneration, direction: event.direction,
        targetSpeedDip: event.targetSpeedDip, bounds: event.bounds ?? null,
        timestamp: event.timestamp, receivedAt,
      };
      return true;
    }
    const paused = event.paused === true;
    const sameMovement = Boolean(event.movementId && current.movementId === event.movementId);
    const kind = event.kind === 'start' && sameMovement && !newGeneration ? 'walk' : event.kind;
    const moving = !paused && event.direction !== 0 &&
      event.actualSpeedDip >= 1 && event.targetSpeedDip >= 1;
    // 真机修复：start/turn 预转身（窗口未动、actualSpeed=0）也要让渲染层立即开始转身，
    // 同一 movement 的后续无速度事件沿用 turning，直到实测速度到达或 stop/pause。
    const turning = !paused && !moving && event.direction !== 0 && event.targetSpeedDip >= 1 &&
      (event.kind === 'start' || event.kind === 'turn' || (current.turning === true && sameMovement));
    const direction = moving || turning ? event.direction : current.direction;
    this.state = {
      kind, active: !paused, moving, ...(turning ? { turning: true } : {}), paused,
      movementId: event.movementId ?? (newGeneration ? null : current.movementId),
      windowGeneration: event.windowGeneration,
      direction,
      actualSpeedDip: event.actualSpeedDip,
      targetSpeedDip: event.targetSpeedDip,
      bounds: event.bounds ?? null,
      timestamp: event.timestamp,
      receivedAt,
    };
    return true;
  }

  /** 每帧读取：超时未更新（主进程停止/窗口停止）或暂停时立即安全归 idle；预转身按专门保持窗口计算。 */
  read(now: number): PetRoamingMotionState {
    const staleMs = this.state.turning === true ? PET_ROAMING_MOTION_TURN_HOLD_MS : this.staleMs;
    if (this.state.active && now - this.state.receivedAt > staleMs) {
      this.state = {
        ...createIdleRoamingMotionState(this.state.windowGeneration),
        movementId: this.state.movementId,
        timestamp: now, receivedAt: now,
      };
    }
    return this.state;
  }

  reset(now = 0): void {
    this.state = createIdleRoamingMotionState(this.state.windowGeneration);
    this.state.receivedAt = now;
  }
}
