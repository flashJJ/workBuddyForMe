import type { VRM } from '@pixiv/three-vrm';
import { NORM_BONE_NAMES, type NormalizedBoneRef } from '../pose/bones';

/** 收集 normalized bone 引用（只读，供 gaze/wiggle/手臂求解叠加用） */
export function collectNormalizedBones(vrm: VRM): Map<string, NormalizedBoneRef> {
  const bones = new Map<string, NormalizedBoneRef>();
  for (const name of NORM_BONE_NAMES) {
    const node = vrm.humanoid?.getNormalizedBoneNode(name);
    if (node) bones.set(name, { name, node, baseQuat: node.quaternion.clone() });
  }
  return bones;
}
