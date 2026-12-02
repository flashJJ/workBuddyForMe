import type { BoneRotation, PoseDefinition } from '../../contracts';
import { POSE_ARM_INTENTS } from './pose-intents';

/** 手臂欧拉只作为没有 arms 语义的旧姿势兜底；有意图的姿势导出时剥掉，避免双真源 */
const ARM_EULER_BONES = new Set([
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
]);

function withoutArmEuler(
  bones: Partial<Record<string, BoneRotation>>,
): Partial<Record<string, BoneRotation>> {
  const next: Partial<Record<string, BoneRotation>> = {};
  for (const [name, rotation] of Object.entries(bones)) {
    if (!ARM_EULER_BONES.has(name)) next[name] = rotation;
  }
  return next;
}

/** v6.6：带意图的姿势自动携带 arms 并去掉手臂欧拉，导出给 POSES 使用 */
export function withArmSemantics(base: readonly PoseDefinition[]): readonly PoseDefinition[] {
  return base.map((pose) => {
    const arms = POSE_ARM_INTENTS[pose.id];
    if (!arms) return pose;
    return {
      ...pose,
      arms,
      bones: withoutArmEuler(pose.bones),
      variants: pose.variants?.map((variant) => ({
        ...variant,
        bones: withoutArmEuler(variant.bones),
      })),
    };
  });
}
