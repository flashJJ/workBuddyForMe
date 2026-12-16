/**
 * v7.8 Task 5：把主进程漫步实际 bounds 位移转为 main→pet 移动事件。
 * 实际速度来自前后真实 window.getBounds() 差值（而非只信目标速度）；同一 movementId
 * 重复 start 合并成 walk；停止/归位仍带最后 movementId 供渲染层幂等收敛。
 */
import {
  PET_ROAMING_MOTION_MAX_SPEED_DIP, parsePetRoamingMotionEvent,
  type PetRoamingMotionEvent, type PetRoamingMotionKind,
} from '@wbfm/shared/pet';
import type { Rect } from '../pet-state';
import type { RoamSnapshot } from './pet-roaming-path';

export interface PetRoamingMotionEmitterDeps {
  send: (event: PetRoamingMotionEvent) => void;
  now?: () => number;
}

const clampSpeed = (value: number): number =>
  Number.isFinite(value) ? Math.min(PET_ROAMING_MOTION_MAX_SPEED_DIP, Math.max(0, value)) : 0;

export class PetRoamingMotionEmitter {
  private previousBounds: Rect | null = null;
  private previousAt = 0;
  private lastMovementId: string | null = null;

  constructor(private readonly deps: PetRoamingMotionEmitterDeps) {}

  reset(): void {
    this.previousBounds = null;
    this.previousAt = 0;
    this.lastMovementId = null;
  }

  emit(
    kindRequest: PetRoamingMotionKind,
    snapshot: RoamSnapshot,
    bounds: Rect,
    windowGeneration: number,
    paused = false,
  ): PetRoamingMotionEvent | null {
    const now = this.deps.now?.() ?? Date.now();
    const dt = this.previousAt > 0 ? now - this.previousAt : 0;
    let actualSpeedDip = 0;
    let dx = 0;
    if (this.previousBounds && dt > 0 && dt <= 500) {
      dx = bounds.x - this.previousBounds.x;
      const dy = bounds.y - this.previousBounds.y;
      actualSpeedDip = clampSpeed((Math.hypot(dx, dy) / dt) * 1000);
    }
    const movementId = snapshot.movementId ?? this.lastMovementId;
    const direction: -1 | 0 | 1 = Math.abs(dx) > 0.25
      ? (dx > 0 ? 1 : -1)
      : snapshot.direction;
    const kind: PetRoamingMotionKind =
      kindRequest === 'start' && this.lastMovementId === movementId ? 'walk' : kindRequest;
    const stopped = kind === 'stop' || kind === 'idle';
    const event: PetRoamingMotionEvent = {
      kind,
      movementId,
      windowGeneration,
      direction: paused || stopped ? (stopped ? snapshot.direction : 0) : direction,
      actualSpeedDip: stopped || paused ? 0 : actualSpeedDip,
      targetSpeedDip: stopped || paused ? 0 : clampSpeed(snapshot.speedDip),
      timestamp: now,
      paused: paused || undefined,
      bounds: {
        x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      },
    };
    const validated = parsePetRoamingMotionEvent(event);
    if (!validated) return null;
    this.previousBounds = { ...bounds };
    this.previousAt = now;
    if (snapshot.movementId) this.lastMovementId = snapshot.movementId;
    if (stopped) this.lastMovementId = null;
    this.deps.send(validated);
    return validated;
  }
}
