/**
 * v6.1 M1：动作采样应用（从 vrm.ts 抽出，保持单文件行数门禁）。
 *
 * 负责「关键帧采样 → 姿势混合 → 执行器/手臂意图/欧拉」的写入顺序：
 * 执行器（停留姿势）> 过渡执行器 > 手臂意图插值 > 欧拉兜底。
 * 世界方向意图与降级标记都在这里收口，运行时只读取结果。
 */

import type { BoneMask, BoneRotation, MotionDefinition, PoseDefinition } from '../contracts';
import type { MotionSample } from '../motion';
import { sampleMotion } from '../motion';
import { applyPose, blendPoses, type PoseLibrary } from '../pose';
import { POSE_EXECUTORS, resolveTransitionExecutor } from './vrm-executors';
import { applyMotionArmIntent } from '../arms/motion-intent';
import type { NormalizedBoneRef } from '../../pose/bones';
import type { Skeleton } from '../skeleton';

/** 复用运行时的采样/混合缓冲，避免每帧分配 */
export class VrmMotionApplier {
  /** 最近一次应用里缺失手臂意图的姿势 id（null = 无降级） */
  degraded: string | null = null;

  constructor(
    private readonly skeleton: Skeleton,
    private readonly bones: Map<string, NormalizedBoneRef>,
    private readonly poses: PoseLibrary,
    private readonly sample: MotionSample,
    private readonly blended: PoseDefinition,
    private readonly blendedBones: Map<string, BoneRotation>,
  ) {}

  apply(
    motion: MotionDefinition,
    elapsedMs: number,
    weight: number,
    offsetMs: number,
    mask: BoneMask,
    frameYaw: number,
  ): number {
    this.degraded = null;
    const sample = sampleMotion(this.sample, motion, elapsedMs, offsetMs);
    // T2.1：停留姿势命中执行器（垂臂/托腮/干饭等）时优先世界方向执行器，
    // 不再让欧拉手臂覆盖执行器结果；进入/退出仍由过渡执行器与意图插值负责。
    const holdExecutor = sample.from === sample.to ? POSE_EXECUTORS[sample.from] : undefined;
    if (holdExecutor) {
      holdExecutor(this.skeleton, this.bones, weight, sample.timeMs / 1000, frameYaw);
      return 1;
    }
    let pose = sample.from ? this.poses.get(sample.from) : undefined;
    if (sample.from !== sample.to && sample.t > 0) {
      pose = blendPoses(
        this.poses,
        this.blended,
        this.blendedBones,
        sample.from,
        sample.to,
        sample.t,
        mask,
      );
    } else if (sample.t >= 1) {
      pose = this.poses.get(sample.to) ?? pose;
    }
    const transition = resolveTransitionExecutor(sample.from, sample.to, sample.t);
    if (transition) {
      return this.applyExecutorPose(transition.id, weight * transition.progress, frameYaw);
    }
    const written = pose ? applyPose(this.skeleton, pose, { weight, additive: false }) : 0;
    this.degraded = applyMotionArmIntent(
      this.bones,
      frameYaw,
      sample,
      weight,
      mask,
      this.poses,
    );
    return written;
  }

  /** 过渡执行器：走 POSE_EXECUTORS 保证世界方向一致 */
  private applyExecutorPose(id: string, weight: number, frameYaw: number): number {
    const executor = POSE_EXECUTORS[id];
    if (executor) {
      executor(this.skeleton, this.bones, weight, 0, frameYaw);
      return 1;
    }
    const pose = this.poses.get(id);
    return pose ? applyPose(this.skeleton, pose, { weight, additive: false }) : 0;
  }
}
