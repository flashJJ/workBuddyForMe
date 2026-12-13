/**
 * 走近座位的纯几何：把「座面在演员场景局部坐标中的偏移」换算成舞台走位目标。
 *
 * 只做数值换算，不接触 THREE / VrmStageMove；座位固定在世界坐标后，
 * 演员每一帧的旋转与缩放都参与换算，避免走近方向随朝向漂移。
 */

export interface SeatApproachInput {
  /** 座面相对演员场景局部的水平偏移（米） */
  seat: { x: number; z: number };
  /** 当前舞台走位点（VrmStageMove.point） */
  stage: { x: number; z: number };
  /** 演员当前场景 Y 旋转（含 VRM0 基准 π） */
  yaw: number;
  /** 演员世界缩放 */
  scale: number;
  /** 走位点 z → 世界 z 的比例；与 VrmStageMove.apply 保持一致 */
  zRatio?: number;
  msPerMeter?: number;
  minDurationMs?: number;
  maxDurationMs?: number;
}

export interface SeatApproachPlan {
  target: { x: number; z: number };
  /** 实际要走的世界水平距离（米） */
  distanceM: number;
  durationMs: number;
}

const DEFAULT_Z_RATIO = 0.4;
const DEFAULT_MS_PER_METER = 900;
const MIN_DURATION_MS = 240;
const MAX_DURATION_MS = 1800;

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function planSeatApproach(input: SeatApproachInput): SeatApproachPlan {
  const scale = positive(input.scale, 1);
  const cos = Math.cos(input.yaw);
  const sin = Math.sin(input.yaw);
  // 演员局部座面 → 世界偏移：world = R(yaw)·local·scale；走到该偏移上即可让座面回到脚下。
  const dx = scale * (cos * input.seat.x + sin * input.seat.z);
  const dz = scale * (-sin * input.seat.x + cos * input.seat.z);
  const zRatio = positive(input.zRatio, DEFAULT_Z_RATIO);
  const distanceM = Math.hypot(dx, dz);
  const msPerMeter = positive(input.msPerMeter, DEFAULT_MS_PER_METER);
  const minMs = positive(input.minDurationMs, MIN_DURATION_MS);
  const maxMs = Math.max(minMs, positive(input.maxDurationMs, MAX_DURATION_MS));
  return {
    target: { x: input.stage.x + dx, z: input.stage.z + dz / zRatio },
    distanceM,
    durationMs: Math.min(maxMs, Math.max(minMs, distanceM * msPerMeter)),
  };
}
