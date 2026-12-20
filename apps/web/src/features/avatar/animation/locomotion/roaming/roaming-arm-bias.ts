import type { VRM } from '@pixiv/three-vrm';
import {
  computeRoamingArmBias, type RoamingArmBias, type RoamingArmEndpoints,
} from './roaming-gait-shape';

type BoneLike = {
  matrixWorld?: { elements: ArrayLike<number> };
  updateWorldMatrix?: (parents: boolean, children: boolean) => void;
};

/** 从当前 VRM 归一化骨骼读取 upperArm/hand 世界位姿，计算摆臂中心偏置（缺失骨骼回落）。 */
export function measureRoamingArmBias(
  vrm: Pick<VRM, 'humanoid'>,
  forward: { x: number; y: number; z: number },
  armSwingRad: number,
): RoamingArmBias {
  const point = (name: string): { x: number; y: number; z: number } | null => {
    const node = vrm.humanoid?.getNormalizedBoneNode?.(name as never) as unknown as BoneLike | null;
    if (!node?.updateWorldMatrix || !node.matrixWorld) return null;
    node.updateWorldMatrix(true, false);
    const e = node.matrixWorld.elements;
    return { x: e[12]!, y: e[13]!, z: e[14]! };
  };
  const arm = (side: 'left' | 'right'): RoamingArmEndpoints | null => {
    const shoulder = point(`${side}UpperArm`);
    const hand = point(`${side}Hand`);
    return shoulder && hand ? { shoulder, hand } : null;
  };
  return computeRoamingArmBias(
    forward,
    { left: arm('left'), right: arm('right') },
    armSwingRad,
  );
}
