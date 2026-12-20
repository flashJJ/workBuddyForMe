/**
 * v7.11 Task 3：将 WindowAnchorTracker 快照与转场事件转换为共享 PetWindowAnchorStateEvent（经 pet IPC 只读广播）。
 * - 只发送通过共享严格解析的事件；速度按实际窗口边界差计算并夹在冻结上限内；
 * - 含 status/reason/edge/接触参数/实际与目标速度/movementId/petWindowGeneration/anchorGeneration；
 * - 新 petWindowGeneration 自动重置速度采样；不保存窗口标题/正文/路径。
 */
import {
  PET_WINDOW_ANCHOR_MAX_SPEED_DIP,
  parsePetWindowAnchorStateEvent,
  type PetWindowAnchorContact,
  type PetWindowAnchorEdge,
  type PetWindowAnchorReason,
  type PetWindowAnchorStateEvent,
  type PetWindowAnchorStatus,
} from '@wbfm/shared/pet';
import type { WindowAnchorSnapshot, WindowEdgeTransitionEvent } from '../../pet-sit/window-anchor';

type Bounds = { x: number; y: number; width: number; height: number };

export interface WindowAnchorStateEmitterDeps {
  send: (event: PetWindowAnchorStateEvent) => void;
  now?: () => number;
  contactToleranceDip?: number;
}

function boundsLag(a: Bounds, b: Bounds): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export class WindowAnchorStateEmitter {
  private lastBounds: Bounds | null = null;
  private lastAt = 0;
  private lastPetGeneration = -1;

  constructor(private readonly deps: WindowAnchorStateEmitterDeps) {}

  reset(): void {
    this.lastBounds = null;
    this.lastAt = 0;
  }

  emitSnapshot(snapshot: WindowAnchorSnapshot): PetWindowAnchorStateEvent | null {
    if (!snapshot) return null;
    const now = this.now();
    const petGeneration = snapshot.petWindowGeneration ?? 0;
    const bounds = snapshot.lastBounds;
    const actualSpeedDip = this.sampleSpeed(bounds, now, petGeneration);
    const status: PetWindowAnchorStatus = snapshot.status;
    const edge = snapshot.edge as PetWindowAnchorEdge | null;
    const contact: PetWindowAnchorContact | null =
      snapshot.edge && snapshot.offsetDip
        ? {
            offsetX: snapshot.offsetDip.x,
            offsetY: snapshot.offsetDip.y,
            contactToleranceDip: this.deps.contactToleranceDip ?? 8,
          }
        : null;
    const active = status === 'attached';
    const healthReasonValid = snapshot.reason === null || snapshot.reason === undefined
      ? null
      : this.validReason(snapshot.reason);
    const reason: PetWindowAnchorReason | null = active
      ? null
      : status === 'idle'
        ? null
        : healthReasonValid ?? 'stopped';
    const targetSpeedDip = active && bounds && snapshot.targetBounds
      ? clampSpeed(boundsLag(bounds, snapshot.targetBounds) * 20)
      : 0;
    const event: PetWindowAnchorStateEvent = {
      status,
      reason,
      edge: status === 'idle' ? null : edge,
      contact: status === 'idle' ? null : contact,
      actualSpeedDip,
      targetSpeedDip,
      movementId: snapshot.movementId ?? null,
      petWindowGeneration: petGeneration,
      anchorGeneration: snapshot.anchorGeneration,
      timestamp: now,
    };
    return this.send(event);
  }

  emitTransition(event: WindowEdgeTransitionEvent): PetWindowAnchorStateEvent | null {
    if (!event) return null;
    const now = this.now();
    const petGeneration = event.petWindowGeneration;
    const actualSpeedDip = this.sampleSpeed(event.actualBounds, now, petGeneration);
    const active = event.status === 'transitioning' || event.status === 'attached';
    const edge = event.edge as PetWindowAnchorEdge | null;
    const contact: PetWindowAnchorContact | null = edge
      ? { offsetX: 0, offsetY: 0, contactToleranceDip: this.deps.contactToleranceDip ?? 8 }
      : null;
    const reason: PetWindowAnchorReason | null = active
      ? null
      : this.validReason(event.reason ?? 'stopped') ?? 'stopped';
    const targetSpeedDip = active && event.actualBounds && event.targetBounds
      ? clampSpeed(boundsLag(event.actualBounds, event.targetBounds) * 20)
      : 0;
    const state: PetWindowAnchorStateEvent = {
      status: event.status,
      reason,
      edge,
      contact,
      actualSpeedDip,
      targetSpeedDip,
      movementId: event.movementId,
      petWindowGeneration: petGeneration,
      anchorGeneration: event.anchorGeneration,
      timestamp: event.timestamp > 0 ? event.timestamp : now,
    };
    return this.send(state);
  }

  private send(event: PetWindowAnchorStateEvent): PetWindowAnchorStateEvent | null {
    const parsed = parsePetWindowAnchorStateEvent(event);
    if (!parsed) return null;
    try {
      this.deps.send(parsed);
    } catch {
      // 发送失败不影响主进程锚点/转场控制
    }
    return parsed;
  }

  private sampleSpeed(bounds: Bounds | null, now: number, petGeneration: number): number {
    if (petGeneration !== this.lastPetGeneration) {
      this.lastGenerationReset(petGeneration, bounds, now);
      return 0;
    }
    if (!bounds) {
      this.lastBounds = null;
      this.lastAt = now;
      return 0;
    }
    const prev = this.lastBounds;
    const prevAt = this.lastAt;
    this.lastBounds = { ...bounds };
    this.lastAt = now;
    if (!prev || prevAt <= 0 || now <= prevAt) return 0;
    const delta = boundsLag(bounds, prev);
    return clampSpeed(delta / ((now - prevAt) / 1000));
  }

  private lastGenerationReset(petGeneration: number, bounds: Bounds | null, now: number): void {
    this.lastPetGeneration = petGeneration;
    this.lastBounds = bounds ? { ...bounds } : null;
    this.lastAt = now;
  }

  private validReason(value: string): PetWindowAnchorReason | null {
    const candidate = parsePetWindowAnchorStateEvent({
      status: 'detached', reason: value, edge: null, contact: null,
      actualSpeedDip: 0, targetSpeedDip: 0, movementId: null,
      petWindowGeneration: 1, anchorGeneration: 0, timestamp: 1,
    });
    return candidate?.reason ?? null;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}

function clampSpeed(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(PET_WINDOW_ANCHOR_MAX_SPEED_DIP, value);
}
