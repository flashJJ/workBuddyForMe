/**
 * v7.8 Task 2：步态腿两骨解析求解（复用 animation/ik/two-bone）。
 * 只处理几何：目标超出腿长/过度折叠时收缩到有限膝弯可达范围并标记 degraded，
 * 不强行拉直膝盖、不产生 NaN；骨骼写回由适配器/工装负责。
 */
import { solveTwoBone, type Vec3 } from '../ik';

export const GAIT_LEG_SOLVER_SCHEMA = '7.8-gait-leg-solver-v1';

export interface GaitLegInput {
  hip: Vec3;
  target: Vec3;
  pole?: Vec3 | null;
  upperLength: number;
  lowerLength: number;
  /** 距离伸直至少保留的膝弯角（度），默认 5 */
  minBendDeg?: number;
  /** 最大屈膝角（度，从伸直起算），默认 150，对应膝内角 ≥30° */
  maxFlexDeg?: number;
}
export type GaitLegReason =
  | 'unreachable' | 'too-close' | 'degenerate-direction' | 'invalid-input' | 'non-finite' | null;
export interface GaitLegSolution {
  schema: typeof GAIT_LEG_SOLVER_SCHEMA;
  ok: boolean;
  reachable: boolean;
  degraded: boolean;
  softened: boolean;
  reason: GaitLegReason;
  rawDistance: number;
  clampedDistance: number;
  target: Vec3;
  joint: Vec3;
  end: Vec3;
  interiorKneeDeg: number;
  kneeBendDeg: number;
  minReach: number;
  maxReach: number;
  upperLength: number;
  lowerLength: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const vecFinite = (v: Vec3 | null | undefined): v is Vec3 =>
  Boolean(v) && finite(v!.x) && finite(v!.y) && finite(v!.z);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function distanceAtInteriorDegrees(l1: number, l2: number, interiorDeg: number): number {
  const cos = Math.cos((interiorDeg * Math.PI) / 180);
  return Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 - 2 * l1 * l2 * cos));
}

function invalid(reason: GaitLegReason, upperLength: number, lowerLength: number): GaitLegSolution {
  const zero = { x: 0, y: 0, z: 0 };
  return {
    schema: GAIT_LEG_SOLVER_SCHEMA, ok: false, reachable: false, degraded: true, softened: false,
    reason, rawDistance: 0, clampedDistance: 0, target: zero, joint: zero, end: zero,
    interiorKneeDeg: Number.NaN, kneeBendDeg: Number.NaN, minReach: 0, maxReach: 0,
    upperLength, lowerLength,
  };
}

export function solveGaitLeg(input: GaitLegInput): GaitLegSolution {
  if (!input || !vecFinite(input.hip) || !vecFinite(input.target) ||
      !finite(input.upperLength) || !finite(input.lowerLength) ||
      !(input.upperLength > 0) || !(input.lowerLength > 0) ||
      (input.pole !== undefined && input.pole !== null && !vecFinite(input.pole))) {
    return invalid('invalid-input', input?.upperLength ?? 0, input?.lowerLength ?? 0);
  }
  const l1 = input.upperLength;
  const l2 = input.lowerLength;
  const minBendDeg = input.minBendDeg ?? 5;
  const maxFlexDeg = input.maxFlexDeg ?? 150;
  if (!(finite(minBendDeg) && minBendDeg >= 0 && minBendDeg < 90) ||
      !(finite(maxFlexDeg) && maxFlexDeg > minBendDeg && maxFlexDeg < 180)) {
    return invalid('invalid-input', l1, l2);
  }
  const minInterior = 180 - maxFlexDeg;
  const maxInterior = 180 - minBendDeg;
  const minReach = distanceAtInteriorDegrees(l1, l2, minInterior);
  const maxReach = distanceAtInteriorDegrees(l1, l2, maxInterior);
  if (!(finite(minReach) && finite(maxReach) && maxReach > minReach && minReach > 0)) {
    return invalid('invalid-input', l1, l2);
  }

  const dx = input.target.x - input.hip.x;
  const dy = input.target.y - input.hip.y;
  const dz = input.target.z - input.hip.z;
  const rawDistance = Math.hypot(dx, dy, dz);
  let dir: Vec3;
  if (rawDistance < 1e-9) {
    let px = 0, py = -1, pz = 0;
    if (input.pole) {
      px = input.pole.x - input.hip.x;
      py = input.pole.y - input.hip.y;
      pz = input.pole.z - input.hip.z;
      if (!(Math.hypot(px, py, pz) > 1e-9)) { px = 0; py = -1; pz = 0; }
    }
    const length = Math.hypot(px, py, pz);
    dir = { x: px / length, y: py / length, z: pz / length };
  } else {
    dir = { x: dx / rawDistance, y: dy / rawDistance, z: dz / rawDistance };
  }
  if (!finite(dir.x) || !finite(dir.y) || !finite(dir.z)) return invalid('non-finite', l1, l2);

  const degenerate = rawDistance < 1e-9;
  const tooFar = rawDistance > maxReach;
  const tooClose = rawDistance < minReach;
  const clampedDistance = clamp(rawDistance, minReach, maxReach);
  const adjustedTarget = {
    x: input.hip.x + dir.x * clampedDistance,
    y: input.hip.y + dir.y * clampedDistance,
    z: input.hip.z + dir.z * clampedDistance,
  };
  const reachable = !degenerate && !tooFar && !tooClose;
  const solution = solveTwoBone(input.hip, adjustedTarget, input.pole ?? null, l1, l2);
  const numbers = [...Object.values(solution.joint), ...Object.values(solution.end)];
  if (!numbers.every(finite)) return invalid('non-finite', l1, l2);

  const ax = input.hip.x - solution.joint.x;
  const ay = input.hip.y - solution.joint.y;
  const az = input.hip.z - solution.joint.z;
  const bx = solution.end.x - solution.joint.x;
  const by = solution.end.y - solution.joint.y;
  const bz = solution.end.z - solution.joint.z;
  const la = Math.hypot(ax, ay, az);
  const lb = Math.hypot(bx, by, bz);
  if (!(la > 1e-9) || !(lb > 1e-9)) return invalid('non-finite', l1, l2);
  const cosine = clamp((ax * bx + ay * by + az * bz) / (la * lb), -1, 1);
  const interiorKneeDeg = (Math.acos(cosine) * 180) / Math.PI;
  if (!finite(interiorKneeDeg)) return invalid('non-finite', l1, l2);

  const reason: GaitLegReason = degenerate ? 'degenerate-direction'
    : tooFar ? 'unreachable' : tooClose ? 'too-close' : null;
  return {
    schema: GAIT_LEG_SOLVER_SCHEMA,
    ok: true, reachable, degraded: !reachable, softened: !reachable, reason,
    rawDistance, clampedDistance, target: adjustedTarget,
    joint: solution.joint, end: solution.end,
    interiorKneeDeg, kneeBendDeg: 180 - interiorKneeDeg,
    minReach, maxReach, upperLength: l1, lowerLength: l2,
  };
}
