/**
 * v6.18 B-123：头颈「合成」限位的运行时裁剪。
 *
 * 单骨限位拦不住叠加：剧本动作 / 待机颈压 / 视线微倾 / 交互三段式 / 呼吸扰动
 * 分别写 neck/head，单看每个都合规，合起来却可能把头折进胸口。
 * 这里在 `vrm.update` 之前按「neck+head 体轴俯仰/侧倾求和」统一裁剪：
 * 先削 head（离眼睛近、视觉更敏感），不足再削 neck；各自 yaw 保留。
 */

import * as THREE from 'three';
import { HEAD_CHAIN_LIMITS } from '../animation/constraints';
import type { RigFrame } from '../animation/skeleton';
import type { NormalizedBoneRef } from './bones';

/** 与 `quatFromEuler`（姿势数据）保持同一顺序，保证分解/重建可逆 */
const EULER_ORDER = 'XYZ' as const;
const BASE = new THREE.Quaternion();
const DELTA = new THREE.Quaternion();
const EULER = new THREE.Euler(0, 0, 0, EULER_ORDER);
const REBUILT = new THREE.Quaternion();
const DEFAULT_RIG_FRAME: Readonly<RigFrame> = { x: 1, z: 1 };

export interface HeadChainAngles {
  /** 体轴俯仰（+ 前倾），弧度 */
  pitch: number;
  /** 体轴侧倾（+ 角色左侧），弧度 */
  roll: number;
}

/** 单骨骼相对绑定姿态的体轴俯仰/侧倾（按 rigFrame 归一，VRM0 取反） */
function anglesOf(bone: NormalizedBoneRef, rigFrame: Readonly<RigFrame>): HeadChainAngles {
  DELTA.copy(bone.node.quaternion).multiply(BASE.copy(bone.baseQuat).invert());
  EULER.setFromQuaternion(DELTA, EULER_ORDER);
  return { pitch: EULER.x * rigFrame.x, roll: EULER.z * rigFrame.z };
}

/** 读当前 neck+head 合成幅度；审计、测试与裁剪共用同一口径 */
export function measureHeadChain(
  neck: NormalizedBoneRef,
  head: NormalizedBoneRef,
  rigFrame: Readonly<RigFrame> = DEFAULT_RIG_FRAME,
): HeadChainAngles {
  const neckAngles = anglesOf(neck, rigFrame);
  const headAngles = anglesOf(head, rigFrame);
  return { pitch: neckAngles.pitch + headAngles.pitch, roll: neckAngles.roll + headAngles.roll };
}

/** v7.7：实际骨骼四元数只读回读（相对 REST 的体轴角 + 当前局部四元数）。 */
export interface BoneQuatReadback {
  yaw: number;
  pitch: number;
  roll: number;
  quat: [number, number, number, number];
}

export interface BoneCompositeReadback {
  head: BoneQuatReadback | null;
  neck: BoneQuatReadback | null;
  spine: BoneQuatReadback | null;
  /** neck+head 合成：pitch/roll 复用限位口径，yaw 为两骨相对 REST 的局部 yaw 之和 */
  chain: { yaw: number; pitch: number; roll: number } | null;
}

function readBoneQuat(bone: NormalizedBoneRef, rigFrame: Readonly<RigFrame>): BoneQuatReadback {
  DELTA.copy(bone.node.quaternion).multiply(BASE.copy(bone.baseQuat).invert());
  EULER.setFromQuaternion(DELTA, EULER_ORDER);
  const q = bone.node.quaternion;
  return {
    yaw: EULER.y,
    pitch: EULER.x * rigFrame.x,
    roll: EULER.z * rigFrame.z,
    quat: [q.x, q.y, q.z, q.w],
  };
}

/** 只读当前骨骼实际合成角；不写骨骼、不刷新 REST，缺失骨骼保持 null。 */
export function measureBoneComposite(
  bones: ReadonlyMap<string, NormalizedBoneRef>,
  rigFrame: Readonly<RigFrame> = DEFAULT_RIG_FRAME,
): BoneCompositeReadback {
  const headBone = bones.get('head');
  const neckBone = bones.get('neck');
  const spineBone = bones.get('spine');
  const head = headBone ? readBoneQuat(headBone, rigFrame) : null;
  const neck = neckBone ? readBoneQuat(neckBone, rigFrame) : null;
  const spine = spineBone ? readBoneQuat(spineBone, rigFrame) : null;
  let chain: BoneCompositeReadback['chain'] = null;
  if (headBone && neckBone && head && neck) {
    const measured = measureHeadChain(neckBone, headBone, rigFrame);
    chain = { yaw: head.yaw + neck.yaw, pitch: measured.pitch, roll: measured.roll };
  }
  return { head, neck, spine, chain };
}

/** 重写单骨骼的体轴俯仰/侧倾，保留 yaw */
function writeAngles(
  bone: NormalizedBoneRef,
  rigFrame: Readonly<RigFrame>,
  pitch: number,
  roll: number,
): void {
  DELTA.copy(bone.node.quaternion).multiply(BASE.copy(bone.baseQuat).invert());
  EULER.setFromQuaternion(DELTA, EULER_ORDER);
  EULER.x = pitch * rigFrame.x;
  EULER.z = roll * rigFrame.z;
  REBUILT.setFromEuler(EULER);
  bone.node.quaternion.multiplyQuaternions(REBUILT, bone.baseQuat);
}

/** 同向才可吸收；返回实际从 value 中扣掉的量 */
function absorb(value: number, excess: number): number {
  if (value === 0 || excess === 0 || Math.sign(value) !== Math.sign(excess)) return 0;
  return Math.sign(excess) * Math.min(Math.abs(value), Math.abs(excess));
}

function overflow(value: number, max: number): number {
  return value - Math.min(max, Math.max(-max, value));
}

/**
 * 合成限位裁剪；返回 true 表示改写了骨骼。
 * 迭代 3 次：欧拉分解存在轴间耦合，单次裁剪后可能残留微小超限。
 */
export function clampHeadChain(
  neck: NormalizedBoneRef,
  head: NormalizedBoneRef,
  rigFrame: Readonly<RigFrame> = DEFAULT_RIG_FRAME,
  limits: { pitch: number; roll: number } = HEAD_CHAIN_LIMITS,
): boolean {
  let changed = false;
  for (let pass = 0; pass < 3; pass += 1) {
    const neckAngles = anglesOf(neck, rigFrame);
    const headAngles = anglesOf(head, rigFrame);
    let pitchExcess = overflow(neckAngles.pitch + headAngles.pitch, limits.pitch);
    let rollExcess = overflow(neckAngles.roll + headAngles.roll, limits.roll);
    if (Math.abs(pitchExcess) < 1e-6 && Math.abs(rollExcess) < 1e-6) break;

    const headPitch = absorb(headAngles.pitch, pitchExcess);
    headAngles.pitch -= headPitch;
    pitchExcess -= headPitch;
    const headRoll = absorb(headAngles.roll, rollExcess);
    headAngles.roll -= headRoll;
    rollExcess -= headRoll;
    const neckPitch = absorb(neckAngles.pitch, pitchExcess);
    neckAngles.pitch -= neckPitch;
    pitchExcess -= neckPitch;
    const neckRoll = absorb(neckAngles.roll, rollExcess);
    neckAngles.roll -= neckRoll;
    rollExcess -= neckRoll;

    const headChanged = headPitch !== 0 || headRoll !== 0;
    const neckChanged = neckPitch !== 0 || neckRoll !== 0;
    if (!headChanged && !neckChanged) break;
    if (headChanged) writeAngles(head, rigFrame, headAngles.pitch, headAngles.roll);
    if (neckChanged) writeAngles(neck, rigFrame, neckAngles.pitch, neckAngles.roll);
    changed = true;
  }
  return changed;
}
