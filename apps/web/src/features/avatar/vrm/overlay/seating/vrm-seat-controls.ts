import type { VRM } from '@pixiv/three-vrm';
import type { SeatTarget } from '../../../animation/seating';
import { debugSeatTarget, sitOnProp, type ResolvedSeatDebug, type SeatPropLookup } from './vrm-seat-target';

export interface SitResult {
  ok: boolean;
  reasons: string[];
  resolution?: ResolvedSeatDebug;
}

interface SeatPoseTarget {
  setSeatTarget(target: SeatTarget | null): string | null;
  readonly seatDebug: Record<string, unknown>;
}

/** 控制器外观的座椅入口：道具解析、预检与姿态写入的唯一编排点。 */
export class VrmSeatControls {
  private lastResolution: ResolvedSeatDebug | null = null;

  constructor(
    private readonly vrm: VRM,
    private readonly props: SeatPropLookup,
    private readonly pose: SeatPoseTarget,
  ) {}

  sitOnProp(idOrInstance: string): SitResult {
    const resolved = sitOnProp(this.vrm, this.props, idOrInstance);
    this.lastResolution = resolved;
    if (!resolved.target) return { ok: false, reasons: resolved.reasons, resolution: resolved };
    const invalid = this.pose.setSeatTarget(resolved.target);
    return invalid
      ? { ok: false, reasons: [invalid], resolution: resolved }
      : { ok: true, reasons: [], resolution: resolved };
  }

  sitOnDebug(seatY: number, floorY: number, z = 0): SitResult {
    const target = debugSeatTarget(seatY, floorY, z);
    const invalid = this.pose.setSeatTarget(target);
    return invalid ? { ok: false, reasons: [invalid] } : { ok: true, reasons: [] };
  }

  standUp(): void {
    this.pose.setSeatTarget(null);
  }

  get debug(): Record<string, unknown> {
    return { ...this.pose.seatDebug, resolution: this.lastResolution };
  }
}
