import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { BoneQuat } from '../contracts';
import { Skeleton, type RigFrame, type SkeletonBone } from '../skeleton';
import type { NormalizedBoneRef } from '../../pose/bones';

/**
 * v6.6：按模型版本给出躯干姿势的 rig 镜像。
 *
 * VRM0 经 rotateVRM0 后归一化骨骼的 +X/+Z 相对身体语义与 VRM1 相反；
 * 场景旋转只影响世界朝向，不改变骨骼相对身体的轴，所以优先看 metaVersion。
 * 旧夹具没有 meta 时退回头部世界 X 轴标定（pitchSign）。
 */
export function rigFrameOf(vrm: VRM, pitchSign: number): Readonly<RigFrame> {
  const metaVersion = vrm.meta?.metaVersion;
  const mirror = metaVersion === '0' ? -1 : metaVersion === '1' ? 1 : pitchSign < 0 ? -1 : 1;
  return { x: mirror, z: mirror, handRig: vrm.meta?.metaVersion === '1' ? 'vrm1' : 'vrm0' };
}

/**
 * v6.6：从 adapters/vrm.ts 抽出，守住单文件行数门禁。
 *
 * normal bone → Skeleton 读写句柄（read 复用调用方 out，不分配）；
 * rigFrame 由姿态层按模型版本传入，躯干欧拉在 applyPose 内归一。
 */
export function createVrmSkeleton(
  normBones: Map<string, NormalizedBoneRef>,
  rigFrame?: Readonly<RigFrame>,
): Skeleton {
  const bones: SkeletonBone[] = [];
  for (const ref of normBones.values()) {
    const node: THREE.Object3D = ref.node;
    bones.push({
      name: ref.name,
      read(out: BoneQuat): BoneQuat {
        out.x = node.quaternion.x;
        out.y = node.quaternion.y;
        out.z = node.quaternion.z;
        out.w = node.quaternion.w;
        return out;
      },
      write(quat: BoneQuat): void {
        node.quaternion.set(quat.x, quat.y, quat.z, quat.w);
      },
    });
  }
  return new Skeleton(bones, rigFrame);
}
