import type { StagePoint } from '@wbfm/shared/schemas';
import type { ResolvedSeatDebug } from './vrm-seat-target';

/** 入座序列对姿态/走位的最小依赖；与 controls 具体实现解耦以避免类型环。 */
export interface SeatSequencePose {
  readonly stageMove: {
    readonly point: StagePoint;
    readonly moving: boolean;
    moveTo(target: StagePoint, durationMs?: number): void;
    stop(): void;
  };
  setFacing(yaw: number): void;
  readonly facingTarget: number;
  readonly facingSettled: boolean;
}

/** sequence 对座椅外观/道具解析层的最小依赖，避免反向 import controls。 */
export interface SeatSequenceHost {
  readonly debug: Record<string, unknown>;
  pin(idOrInstance: string): boolean;
  inspect(idOrInstance: string): ResolvedSeatDebug;
  sitNow(idOrInstance: string): { ok: boolean; reasons: string[] };
  clearSeatTarget(): void;
}
