import type { OrientationFrame, PropYawByTopology } from '@wbfm/shared/schemas';

/** Task1B 纯数学部分；不推进 runner、不读 Three，也不代表运行时已完成同帧接线。 */
export interface OrientationFrameInput {
  frameId: number;
  referenceFrame?: OrientationFrame['referenceFrame'];
  baseSceneRotationY: number;
  turnYaw: number;
  sceneFacingCurrent: number;
  sceneFacingLock: number;
  swayYaw: number;
  rootYaw: number;
  parentWorldYaw?: number | null;
  attentionYaw?: number | null;
  movementYaw?: number;
  /** 默认 null：当前没有身体跟随道具节点。 */
  bodyFollowingPropYaw?: number | null;
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function createOrientationFrame(input: OrientationFrameInput): OrientationFrame {
  const turnYaw = finite(input.turnYaw ?? 0);
  const lock = Math.max(0, Math.min(1, finite(input.sceneFacingLock ?? 0)));
  const current = finite(input.sceneFacingCurrent ?? 0);
  const swayYaw = finite(input.swayYaw ?? 0);
  const rootYaw = finite(input.rootYaw ?? 0);
  const extraYaw = swayYaw + rootYaw;
  const delta = turnYaw * (1 - lock) + extraYaw + current;
  const propYaw: PropYawByTopology = {
    // 现有 VrmPropLayer 场景根只消费 SceneFacing.current。
    sceneFixed: current,
    bodyFollowing: input.bodyFollowingPropYaw === undefined
      ? null : finite(input.bodyFollowingPropYaw ?? 0, 0),
    hand: 'bone-world',
  };
  return {
    frameId: Number.isSafeInteger(input.frameId) ? input.frameId : 0,
    referenceFrame: input.referenceFrame ?? 'vrm-local',
    baseSceneRotationY: finite(input.baseSceneRotationY ?? 0),
    turnYaw,
    sceneFacingCurrent: current,
    sceneFacingLock: lock,
    swayYaw,
    rootYaw,
    delta,
    effectiveBodyYaw: finite(input.baseSceneRotationY ?? 0) + delta,
    parentWorldYaw: Number.isFinite(input.parentWorldYaw) ? input.parentWorldYaw! : null,
    attentionYaw: Number.isFinite(input.attentionYaw) ? input.attentionYaw! : null,
    movementYaw: finite(input.movementYaw ?? 0),
    propYaw,
  };
}
