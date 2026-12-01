import * as THREE from 'three';
import type { NormalizedBoneRef } from '../../pose/bones';
import { solveHangSide } from './solver';

/**
 * v6.3：idle clip 自带手臂时，按偏离量把外张的手臂收回自然垂臂。
 *
 * 「自适应」而不是固定角度：先量当前大臂的世界方向，与竖直向下比较；
 * - 容差内（走路摆臂等正常幅度）完全不动；
 * - 越接近水平，覆盖权重越高，偏离够大时完全回到垂臂目标；
 * - 方向求解复用 solveHangSide（世界方向目标，对任意绑定姿态/模型有效）。
 */
const UPPER = new THREE.Vector3();
const LOWER = new THREE.Vector3();
const DIR = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

/** 与自然垂臂的夹角容差（约 28°）：小于它视为正常摆臂 */
const TOLERANCE_RAD = (28 * Math.PI) / 180;
/** 超过该夹角（约 75°）完全按垂臂求解 */
const FULL_RAD = (75 * Math.PI) / 180;
/** 最大覆盖权重：1 = 偏离够大时完全回到垂臂目标 */
const MAX_WEIGHT = 1;

export function guardArmHang(
  bones: Map<string, NormalizedBoneRef>,
  weight = 1,
  t = 0,
  frameYaw = 0,
): void {
  if (weight <= 0) return;
  for (const side of ['left', 'right'] as const) {
    const upper = bones.get(`${side}UpperArm`);
    const lower = bones.get(`${side}LowerArm`);
    if (!upper || !lower) continue;
    upper.node.getWorldPosition(UPPER);
    lower.node.getWorldPosition(LOWER);
    DIR.subVectors(LOWER, UPPER);
    if (DIR.lengthSq() < 1e-8) continue;
    const angle = DIR.normalize().angleTo(DOWN);
    if (angle <= TOLERANCE_RAD) continue;
    const progress = Math.min(1, (angle - TOLERANCE_RAD) / (FULL_RAD - TOLERANCE_RAD));
    const eased = progress * progress * (3 - 2 * progress);
    solveHangSide(bones, side, weight * eased * MAX_WEIGHT, t, frameYaw);
  }
}
