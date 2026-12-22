/** VRM 坐姿常量与调试/复位 helper（从 vrm-seating.ts 外提，守 260 行预警） */
import type { NormalizedBoneRef } from '../../../pose/bones';
import type { ChairSeatRig, SeatAnchor, SeatMode, SeatTarget, SeatVec3 } from '../../../animation/seating';
import type { SeatBoneMetrics } from './vrm-seat-metrics';

export const POSE_BY_MODE: Readonly<Record<SeatMode, string>> = {
  sill: 'pose.sit-sill',
  desk: 'pose.sit-desk',
};
export const BLEND_S = 0.35;
export const LEGS = [
  { upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot', key: 'left' },
  { upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot', key: 'right' },
] as const;
/** v6.3：坐姿写过的腿骨；淡出到 0 后要交还绑定姿态（舞台待机不写腿） */
export const LEG_BONE_NAMES = [
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;

export function buildSeatingDebug(input: {
  chairTarget: SeatTarget | null;
  lastChairTarget: SeatTarget | null;
  anchor: SeatAnchor | null;
  readCurrentMetrics: () => SeatBoneMetrics | null;
  lastMetrics: SeatBoneMetrics | null;
  weight: number;
  dropM: number;
  chairReasons: string[];
  lastChairPlacement: { rootDropM: number; hipY: number; feet: { left: SeatVec3; right: SeatVec3 } } | null;
  chairRig: ChairSeatRig | null;
  edgeLeanDebug: unknown;
  windowSeatActive: boolean;
}): Record<string, unknown> {
  const bones = input.chairTarget || input.lastChairTarget ? input.readCurrentMetrics() : input.lastMetrics;
  return {
    mode: input.chairTarget?.mode ?? input.anchor?.mode ?? (input.lastChairTarget ? 'chair-fade' : null),
    weight: +input.weight.toFixed(3), dropM: +input.dropM.toFixed(4),
    target: input.chairTarget ?? input.lastChairTarget,
    reasons: input.chairReasons,
    placement: input.lastChairPlacement,
    rig: input.chairRig,
    bones, lean: input.edgeLeanDebug, windowSeat: input.windowSeatActive,
  };
}

export function restoreSeatingLegs(bones: Map<string, NormalizedBoneRef>): void {
  for (const name of LEG_BONE_NAMES) {
    const ref = bones.get(name);
    if (ref) ref.node.quaternion.copy(ref.baseQuat);
  }
}
