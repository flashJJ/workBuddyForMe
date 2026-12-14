import type { VRM } from '@pixiv/three-vrm';
import type { StagePoint } from '@wbfm/shared/schemas';
import {
  SeatSequence,
  planSeatApproach,
  type SeatSequenceCommand,
  type SeatSequenceObservation,
  type SeatSequencePhase,
} from '../../../animation/seating';
import type { VrmStageMove } from '../stage';
import type { VrmSeatControls } from './vrm-seat-controls';

/** 入座序列对姿态层的最小依赖（真实实现是 VrmPoseLayer）。 */
export interface SeatSequencePose {
  readonly stageMove: VrmStageMove;
  setFacing(yaw: number): void;
  readonly facingTarget: number;
  readonly facingSettled: boolean;
}

export interface SeatSitResult {
  ok: boolean;
  reasons: string[];
}

export interface SeatSequenceDebug {
  phase: SeatSequencePhase;
  propId: string | null;
  gapM: number | null;
  seatYaw: number | null;
  walks: number;
  failure: string | null;
  lastCommand: string | null;
  walk: { target: StagePoint; distanceM: number; durationMs: number } | null;
}

/**
 * 走近 → 转身 → 入座 → 起身的运行时适配。
 *
 * 纯逻辑在 `animation/seating/sequence`，这里只做四件事：
 * 把座椅钉到世界坐标、按当前演员朝向算走位目标、执行命令、把座姿权重回报给状态机。
 * 椅子入座后保持世界坐标，直到被收起（避免起身后重新跟演员滑动）。
 */
export class VrmSeatSequence {
  private readonly logic = new SeatSequence();
  private propId: string | null = null;
  private restoreFacing: number | null = null;
  private gapM: number | null = null;
  private seatYaw: number | null = null;
  private lastCommand: string | null = null;
  private lastWalk: SeatSequenceDebug['walk'] = null;
  /** 与姿态/走位一致的动画时间；低帧率下不能用墙钟误判 align/sit 超时。 */
  private animationMs = 0;
  /** 每次新入座、取消、起身或自然结束递增，供旧指令验证 ownership。 */
  private revision = 0;

  constructor(
    private readonly vrm: VRM,
    private readonly seats: VrmSeatControls,
    private readonly pose: SeatSequencePose,
  ) {}

  /** 从任意距离走到椅前并坐下；座面不可解析/序列占用时直接拒绝。 */
  sitAt(idOrInstance: string): SeatSitResult {
    if (this.logic.active) return { ok: false, reasons: ['seat-sequence-busy'] };
    if (!this.seats.pin(idOrInstance)) return { ok: false, reasons: ['seat-prop-not-mounted'] };
    const resolved = this.seats.inspect(idOrInstance);
    if (!resolved.target || !resolved.propId) {
      return { ok: false, reasons: resolved.reasons.length > 0 ? resolved.reasons : ['seat-unresolved'] };
    }
    this.revision += 1;
    this.propId = resolved.propId;
    this.restoreFacing = this.pose.facingTarget;
    this.gapM = Math.hypot(resolved.target.seat.x, resolved.target.seat.z);
    this.seatYaw = resolved.target.yaw ?? 0;
    this.lastWalk = null;
    this.run(this.logic.start(this.now()));
    return { ok: true, reasons: [] };
  }

  cancel(reason: string): void {
    this.revision += 1;
    this.stop(reason);
  }

  /** 控制器销毁：只作废逻辑代际，不再访问 vrm/pose/props。 */
  abort(): void {
    this.revision += 1;
    this.logic.abort('dispose');
    this.propId = null;
    this.lastWalk = null;
  }

  standUp(): void {
    this.revision += 1;
    this.stop('stand-up');
  }

  update(dtMs = 0): void {
    if (!this.logic.active) return;
    this.animationMs += Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    this.run(this.logic.update(this.now(), this.observe()));
    if (!this.logic.active) this.finish();
  }

  get debug(): SeatSequenceDebug & { revision: number } {
    return {
      revision: this.revision,
      phase: this.logic.current, propId: this.propId, gapM: this.gapM, seatYaw: this.seatYaw,
      walks: this.logic.walks, failure: this.logic.failure, lastCommand: this.lastCommand, walk: this.lastWalk,
    };
  }

  /** 座椅实例被隐藏/移除时，判断是否属于当前序列（含走近阶段）。 */
  ownsProp(propId: string): boolean {
    return this.propId === propId;
  }

  private now(): number {
    return this.animationMs;
  }

  private stop(reason: string): void {
    if (!this.logic.active) return;
    this.run(this.logic.cancel(this.now(), reason));
    if (!this.logic.active) this.finish();
  }

  private observe(): SeatSequenceObservation {
    const resolved = this.propId ? this.seats.inspect(this.propId) : null;
    const seat = resolved?.target?.seat ?? null;
    this.gapM = seat ? Math.hypot(seat.x, seat.z) : null;
    const weight = this.seats.debug.weight;
    return {
      gapM: this.gapM,
      walking: this.pose.stageMove.moving,
      facingSettled: this.pose.facingSettled,
      seatWeight: typeof weight === 'number' ? weight : 0,
    };
  }

  private run(commands: readonly SeatSequenceCommand[]): void {
    for (const command of commands) {
      this.lastCommand = command.type;
      switch (command.type) {
        case 'walk':
          this.walk();
          break;
        case 'face':
          this.face();
          break;
        case 'sit':
          this.sit();
          break;
        case 'stand':
          this.seats.clearSeatTarget();
          break;
        case 'halt':
          this.pose.stageMove.stop();
          break;
      }
    }
  }

  private walk(): void {
    const resolved = this.propId ? this.seats.inspect(this.propId) : null;
    const seat = resolved?.target?.seat;
    if (!seat) {
      this.run(this.logic.reject(this.now(), 'seat-unresolved'));
      return;
    }
    const scene = this.vrm.scene;
    const plan = planSeatApproach({
      seat: { x: seat.x, z: seat.z },
      stage: this.pose.stageMove.point,
      yaw: scene.rotation.y,
      scale: scene.scale.x,
    });
    this.lastWalk = {
      target: plan.target,
      distanceM: +plan.distanceM.toFixed(3),
      durationMs: plan.durationMs,
    };
    this.pose.stageMove.moveTo(plan.target, plan.durationMs);
  }

  private face(): void {
    const resolved = this.propId ? this.seats.inspect(this.propId) : null;
    const yaw = resolved?.target?.yaw ?? this.seatYaw ?? 0;
    this.seatYaw = yaw;
    this.pose.setFacing(yaw);
  }

  private sit(): void {
    if (!this.propId) {
      this.run(this.logic.reject(this.now(), 'seat-unresolved'));
      return;
    }
    const result = this.seats.sitNow(this.propId);
    if (!result.ok) this.run(this.logic.reject(this.now(), result.reasons[0] ?? 'sit-rejected'));
  }

  private finish(): void {
    this.revision += 1;
    this.propId = null;
    this.gapM = null;
    this.seatYaw = null;
    this.lastWalk = null;
    if (this.restoreFacing !== null) this.pose.setFacing(this.restoreFacing);
    this.restoreFacing = null;
  }
}
