import type { VRM } from '@pixiv/three-vrm';
import type { ChairSeatRig, SeatTarget } from '../../../animation/seating';
import { validateSeatTarget } from '../../../animation/seating';
import { debugSeatTarget, resolvePropSeatTarget, type ResolvedSeatDebug, type SeatPropLookup } from './vrm-seat-target';
import { VrmSeatSequence } from './vrm-seat-sequence';
import type { SeatSequencePose } from './seat-types';

export interface SitResult {
  ok: boolean;
  reasons: string[];
  resolution?: ResolvedSeatDebug;
}

interface SeatPoseTarget extends SeatSequencePose {
  setSeatTarget(target: SeatTarget | null): string | null;
  readonly seatDebug: Record<string, unknown>;
}

/**
 * 控制器外观的座椅入口：道具解析、预检、姿态写入与走近序列的唯一编排点。
 * `sitAt` 是靠近椅子后入座；`sitOnProp/sitOnDebug` 保留原地直达（调试/已就位）。
 */
export class VrmSeatControls {
  private lastResolution: ResolvedSeatDebug | null = null;
  /** 当前坐姿目标对应的座椅实例； debug 坐姿没有 propId，保持 null */
  private currentPropId: string | null = null;
  private disposed = false;
  private readonly sequence: VrmSeatSequence;

  constructor(
    private readonly vrm: VRM,
    private readonly props: SeatPropLookup,
    private readonly pose: SeatPoseTarget,
  ) {
    this.sequence = new VrmSeatSequence(vrm, this, pose);
  }

  sitOnProp(idOrInstance: string): SitResult {
    this.sequence.cancel('direct-sit');
    return this.sitNow(idOrInstance);
  }

  /** 序列内执行 sit 命令：不取消当前序列（避免自己打断自己）。 */
  sitNow(idOrInstance: string): SitResult {
    const resolved = this.resolve(idOrInstance);
    this.lastResolution = resolved;
    if (!resolved.target) return { ok: false, reasons: resolved.reasons, resolution: resolved };
    const invalid = this.pose.setSeatTarget(resolved.target);
    if (invalid) return { ok: false, reasons: [invalid], resolution: resolved };
    this.currentPropId = resolved.propId;
    return { ok: true, reasons: [], resolution: resolved };
  }

  sitOnDebug(seatY: number, floorY: number, z = 0): SitResult {
    this.sequence.cancel('direct-sit');
    const target = debugSeatTarget(seatY, floorY, z);
    const invalid = this.pose.setSeatTarget(target);
    if (invalid) return { ok: false, reasons: [invalid] };
    this.currentPropId = null;
    return { ok: true, reasons: [] };
  }

  /** S2：走到椅前 → 转身对齐 → 入座（失败原因见 debug.sequence） */
  sitAt(idOrInstance: string): SitResult {
    if (this.sequence.debug.phase !== 'idle') return { ok: false, reasons: ['seat-sequence-busy'] };
    const resolved = this.inspect(idOrInstance);
    this.lastResolution = resolved;
    if (!resolved.target || !resolved.propId) {
      return { ok: false, reasons: resolved.reasons.length > 0 ? resolved.reasons : ['seat-unresolved'], resolution: resolved };
    }
    // 座高/腿长与水平距离无关：提前拒绝，避免演员白走到椅前才回滚。
    const rig = this.pose.seatDebug.rig as ChairSeatRig | undefined;
    const invalid = rig ? validateSeatTarget(resolved.target, rig) : 'rig-unavailable';
    if (invalid) return { ok: false, reasons: [invalid], resolution: resolved };
    return this.sequence.sitAt(idOrInstance);
  }

  cancelSequence(reason: string): void {
    this.sequence.cancel(reason);
  }

  /** 模型卸载：不发出 stand/halt，避免已释放骨骼被旧回调改写。 */
  dispose(): void {
    this.disposed = true;
    this.currentPropId = null;
    this.sequence.abort();
  }

  updateSequence(dtMs = 0): void {
    this.sequence.update(dtMs);
  }

  standUp(): void {
    this.sequence.standUp();
    this.clearSeatTarget();
  }

  /** 仅当座椅序列仍属于调用方捕获的 revision 时起身；旧指令不能停新序列。 */
  standUpIfRevision(revision: number): boolean {
    if (this.sequence.debug.revision !== revision) return false;
    this.standUp();
    return true;
  }

  /** 只清除坐姿目标（序列内部起身命令也走这里，避免递归） */
  clearSeatTarget(): void {
    this.currentPropId = null;
    this.pose.setSeatTarget(null);
  }

  /** 椅子被 hide/场景回收：走近中立即停下，已坐下/入座中直接起身，避免悬在空中。 */
  onPropReleased(propId: string): void {
    if (this.disposed) return;
    if (this.sequence.ownsProp(propId)) {
      this.sequence.cancel('seat-removed');
      // sitting/seated 的 cancel 只发 stand，需在这里真正清目标；approach 无坐姿目标。
      if (this.currentPropId === propId) this.clearSeatTarget();
      return;
    }
    if (this.currentPropId === propId) this.standUp();
  }

  /** 只量座面、不做水平距离拒绝；走近序列据此计算还差多远。 */
  inspect(idOrInstance: string): ResolvedSeatDebug {
    return this.resolve(idOrInstance, Number.POSITIVE_INFINITY);
  }

  /** 入座序列开始时把椅子固定在世界坐标；椅子本就未挂载时返回 false。 */
  pin(idOrInstance: string): boolean {
    return this.props.pinSeat?.(idOrInstance) ?? true;
  }

  get debug(): Record<string, unknown> {
    return { ...this.pose.seatDebug, resolution: this.lastResolution, sequence: this.sequence.debug };
  }

  private resolve(idOrInstance: string, maxHorizontalGap?: number): ResolvedSeatDebug {
    const prop = this.props.seatProp(idOrInstance);
    const spec = this.props.seatSpec(prop?.id ?? idOrInstance);
    if (!spec?.seat) {
      return {
        target: null, propId: prop?.id ?? null, objectName: null, worldSeat: null,
        reasons: [prop ? 'seat-anchor-missing' : 'prop-not-mounted'],
      };
    }
    return resolvePropSeatTarget(this.vrm, prop, spec.seat.height, {
      z: spec.seat.z, yaw: spec.seat.yaw, maxHorizontalGap,
    });
  }
}
