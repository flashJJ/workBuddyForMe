/**
 * M0c T1.5/T1.6：VRM 适配层。
 *
 * animation/ 目录里唯一允许 import three 的位置：把 normalized bone 包成 Skeleton 句柄，
 * 把行为轨道展开成 Composer 可消费的姿势轨道，并采样 root 轨道（场景位移/摆动）。
 */

import type { ScriptLookTarget } from '@wbfm/shared/schemas';
import type {
  BoneMask,
  BoneRotation,
  PoseDefinition,
  RootOffset,
} from '../contracts';
import { BehaviorLibrary, BehaviorRunner, type RunnerSnapshot } from '../behavior';
import { Composer } from '../composer';
import { MotionLibrary, emptySample, type MotionSample } from '../motion';
import { MorphExecutor, MorphMixer, type MorphDebugSnapshot } from '../morph';
import { BehaviorObserver } from '../observability';
import { applyPose, PoseLibrary } from '../pose';
import type { RigFrame, Skeleton } from '../skeleton';
import { DEFAULT_MOTION_CONTENT, type MotionContent } from '../content';
import { POSE_EXECUTORS, type PoseExecutor } from './vrm-executors';
import { POSE_ARM_INTENTS } from '@wbfm/motion/poses';
import { setArmFrameId, solveArmPair } from '../arms/solver';
import { collectTrackBones, resolveTrack } from './vrm-compose';
import { collectRunnerFrame, type RunnerFrame } from '../frame/runner-frame';
import { BoneCrossFade } from './vrm-crossfade';
import { VrmMotionApplier } from './vrm-motion-apply';
import { ROOT_MOTIONS } from './vrm-root';
import { createVrmSkeleton } from './vrm-skeleton';
import type { NormalizedBoneRef } from '../../pose/bones';
import { motionWritesArms } from '../arms/motion-arm-coverage';

export { createVrmSkeleton } from './vrm-skeleton';

const RUNTIME_MASK: BoneMask = { include: [] };
/** 手部组件只写手指，挂在左右臂组下 */
const HAND_MASK: BoneMask = { include: ['leftArm', 'rightArm'] };
export class VrmAnimationRuntime {
  readonly skeleton: Skeleton;
  readonly handRig: 'vrm0' | 'vrm1';
  readonly poses: PoseLibrary;
  readonly motions: MotionLibrary;
  readonly behaviors: BehaviorLibrary;
  readonly runner: BehaviorRunner;
  /** T1.8：行为观测（阶段切换环形记录 + 轨道权重快照） */
  readonly observer = new BehaviorObserver();
  /** root 轨道输出（场景整体位移/摆动），由 VrmPoseLayer 每帧读取 */
  readonly root: RootOffset = { y: 0, yaw: 0, roll: 0 };

  private readonly composer: Composer;
  private readonly normBones: Map<string, NormalizedBoneRef>;
  private frame: RunnerFrame | null = null;
  private composedFrame: RunnerFrame | null = null;
  private composeCount = 0;
  private readonly sample: MotionSample = emptySample();
  private readonly blendedBones = new Map<string, BoneRotation>();
  private readonly blended: PoseDefinition = {
    id: 'pose.__runtime',
    mask: RUNTIME_MASK,
    bones: {},
  };
  /** 本次行为会话占用的骨骼：捕获帧快照前先回绑定姿态，避免逐帧累加 */
  private readonly composedBones: string[] = [];
  private composed = false;
  /** 行为切换：上一姿势 → 新姿势的手臂交叉淡化 */
  private readonly crossFade = new BoneCrossFade();
  private lastBehaviorId: string | null = null;
  /** T2.2/T2.3：语义表情通道（预览 + 行为轨道） */
  private readonly morphMixer = new MorphMixer();
  /** T2.4：当前行为视线（权重 0 = 无） */
  private lookTargetValue: ScriptLookTarget = 'camera';
  private lookLevel = 0;
  /** 额外转身角：世界方向意图随身体朝向旋转（背对时左右手不镜像到中线） */
  private frameYaw = 0;
  /** 最近一次动作采样中缺失手臂意图的姿势 id（debug / HUD 用；null = 无降级） */
  private armDegraded: string | null = null;
  /** v6.1：动作采样 → 执行器/意图/欧拉的应用器（vrm-motion-apply.ts） */
  private readonly motionApplier: VrmMotionApplier;
  constructor(
    normBones: Map<string, NormalizedBoneRef>,
    content: MotionContent = DEFAULT_MOTION_CONTENT, rigFrame?: Readonly<RigFrame>,
  ) {
    this.normBones = normBones; this.handRig = rigFrame?.handRig ?? 'vrm0';
    this.skeleton = createVrmSkeleton(normBones, rigFrame);
    this.poses = new PoseLibrary(content.poses);
    this.motions = new MotionLibrary(content.motions);
    this.behaviors = new BehaviorLibrary(content.behaviors);
    this.runner = new BehaviorRunner(this.behaviors);
    this.motionApplier = new VrmMotionApplier(
      this.skeleton,
      normBones,
      this.poses,
      this.sample,
      this.blended,
      this.blendedBones,
    );
    this.composer = new Composer(
      this.skeleton,
      this.poses,
      (id, weight, progress, timeMs) => {
        const executor = POSE_EXECUTORS[id];
        if (!executor) return false;
        executor(this.skeleton, this.normBones, weight * progress, timeMs / 1000, this.frameYaw);
        return true;
      },
      (arms, weight) => solveArmPair(this.normBones, arms, weight, this.frameYaw),
    );
  }
  /** 仅构造/模型热替换等明确重建场景允许 rebuild；fit/resize 不调用此方法 */
  captureBase(options: { rebuild?: boolean } = {}): boolean {
    return this.skeleton.capture(undefined, options);
  }
  setFrameYaw(yaw: number, frameId?: number): void { this.frameYaw = yaw; if (frameId !== undefined) setArmFrameId(this.normBones, frameId); }
  captureFrame(): void {
    this.skeleton.captureMixerFrame();
    if (this.composedBones.length > 0) this.skeleton.reset(this.composedBones);
    this.skeleton.captureFrame();
  }
  /** mixer 前恢复纯 clip 基准；remember 先缓存最终姿势供行为交叉淡化 */
  restoreMixerFrame(): void { this.skeleton.restoreMixerFrame(); }
  rememberFrame(): void { this.crossFade.remember(this.skeleton); }
  get active(): boolean { return this.runner.active; }
  get snapshot(): Readonly<RunnerSnapshot> { return this.runner.snapshot; }

  /** T1.8：当前行为 id/阶段/轨道权重与最近过渡 */
  get debug() {
    return this.observer.snapshot(this.runner);
  }

  /** T2.2：挂接语义表情执行器（VRM 适配层构造，运行时不依赖 three 类型） */
  attachMorph(executor: MorphExecutor): void {
    this.morphMixer.attach(executor);
  }

  /** 设置 dev 预览通道（0..1）；null/空 = 释放。行为表情优先于预览 */
  setMorphChannels(channels: Readonly<Record<string, number>> | null): void {
    this.morphMixer.setPreview(channels);
  }

  /** 在 vrm.update 之后、render 之前调用；返回本帧写入的 target 次数 */
  applyMorph(): number {
    return this.morphMixer.apply();
  }

  /** T2.2：表情通道调试快照（dev 面板） */
  get morph(): MorphDebugSnapshot | null {
    return this.morphMixer.debug;
  }

  /** T2.4：行为视线目标；无活动轨道时为 null */
  get activeLookTarget(): ScriptLookTarget | null {
    return this.lookLevel > 0 ? this.lookTargetValue : null;
  }

  /** T2.4：行为权重 × 轨道权重（0..1） */
  get activeLookWeight(): number {
    return this.lookLevel;
  }

  /** v6.1：本帧采样到但缺少手臂意图的姿势 id；null = 无降级 */
  get armIntentDegraded(): string | null {
    return this.armDegraded;
  }

  play(id: string, force = false): boolean {
    const started = force ? this.runner.playNow(id) : this.runner.play(id);
    if (started) this.markBehavior();
    return started;
  }

  stop(clearQueue = false): boolean {
    if (clearQueue) this.runner.clearQueue();
    const stopped = this.runner.stop(); this.markBehavior(); return stopped;
  }

  /** 行为 id 变化时捕获上一姿势作为交叉淡化起点 */
  private markBehavior(): void {
    const id = this.runner.snapshot.id;
    if (id === this.lastBehaviorId) return;
    this.lastBehaviorId = id;
    if (id) {
      // 抓取/落地需要即时反馈，交叉淡化也按 4 倍速收短
      const fast = id === 'behavior.lifted' || id === 'behavior.land';
      this.crossFade.begin(this.skeleton, fast ? 45 : 180);
    } else this.crossFade.reset();
  }

  /** Step 1B：只推进一次 runner，并冻结本帧 root/轨道/claims；尚未写骨骼。 */
  advanceFrame(dtMs: number): RunnerFrame {
    this.armDegraded = null;
    this.runner.update(dtMs);
    this.observer.sample(this.runner);
    this.markBehavior();
    if (this.runner.active) this.crossFade.advance(dtMs, this.runner.weight);
    else this.crossFade.reset();
    this.frame = collectRunnerFrame(this.runner, {
      sampleRoot: (motion, out, elapsed) => ROOT_MOTIONS[motion]?.(out, elapsed),
      resolve: (track, weight, elapsed, totalElapsed) => resolveTrack(track, weight, elapsed, {
        poses: this.poses,
        motions: this.motions,
        sample: this.sample,
        blended: this.blended,
        blendedBones: this.blendedBones,
      }, totalElapsed),
      collectBones: (track) => collectTrackBones(track, this.skeleton, this.poses, this.composedBones),
    });
    this.composedFrame = null;
    Object.assign(this.root, this.frame.root);
    return this.frame;
  }

  get frameResult(): RunnerFrame | null { return this.frame; }

  /** 只消费 advanceFrame 的冻结结果；不得再次遍历 root 或读取 runner 阶段。 */
  composeFrame(): number {
    const frame = this.frame;
    if (!frame) return 0;
    if (frame === this.composedFrame) return this.composeCount;
    const wasComposed = this.composed;
    this.morphMixer.clearBehavior();
    this.lookLevel = 0;
    this.composed = frame.active;
    if (!frame.active) {
      if (wasComposed) {
        this.skeleton.restoreFrame();
        this.skeleton.reset(this.composedBones);
        this.composedBones.length = 0;
      }
      this.composedFrame = frame;
      this.composeCount = 0;
      return 0;
    }
    for (const track of frame.morph) this.morphMixer.collect(track, frame.snapshot.weight);
    for (const track of frame.look) this.collectLook(track, frame.snapshot.weight);
    this.crossFade.apply(this.skeleton);
    this.composeCount = this.composer.compose(frame.tracks);
    this.composedFrame = frame;
    return this.composeCount;
  }

  /** 旧公开入口：合成最近一次 advanceFrame 的冻结结果。 */
  compose(): number { return this.composeFrame(); }

  /** 兼容独立调用：推进 + 合成；VrmPoseLayer 必须分两阶段插入朝向冻结。 */
  update(dtMs: number): number {
    this.advanceFrame(dtMs);
    return this.composeFrame();
  }

  /** T2.4：视线轨道 → 目标；多轨道取权重最大者，不叠加角度 */
  private collectLook(track: { target: ScriptLookTarget; weight?: number }, weight: number): void {
    const scaled = weight * (track.weight ?? 1);
    if (!(scaled > this.lookLevel)) return;
    this.lookLevel = scaled > 1 ? 1 : scaled;
    this.lookTargetValue = track.target;
  }

  /** 单姿势执行器（垂臂/悬空四肢）；没有执行器时走通用 applyPose */
  applyPose(id: string, weight: number, t = 0, additive = true, frameYaw = this.frameYaw): number {
    const executor: PoseExecutor | undefined = POSE_EXECUTORS[id];
    if (executor) {
      executor(this.skeleton, this.normBones, weight, t, frameYaw);
      return 1;
    }
    const pose = this.poses.get(id);
    const written = pose ? applyPose(this.skeleton, pose, { weight, additive }) : 0;
    // v6.6：直接预览姿势与动作采样共用同一张手臂意图表，
    // 不再让「有意图但欧拉只是兜底」的姿势在预览里把双手放到胯部。
    const intent = pose?.arms ?? POSE_ARM_INTENTS[id];
    if (intent) {
      solveArmPair(this.normBones, intent, weight, frameYaw);
      return written || 1;
    }
    return written;
  }

  hasMotion(id: string): boolean {
    return this.motions.has(id);
  }
  motionWritesArms(id: string): boolean { return motionWritesArms(id, this.motions, this.poses); }

  /** 舞台低频微动作：从本帧基准 override，禁止逐帧累积。 */
  applyPoseDefinition(pose: PoseDefinition): number { return applyPose(this.skeleton, pose, { weight: 1, additive: false }); }

  /**
   * 直接采样并应用一个 L2 动作（不经过行为状态机）。
   * 用于待机手部/重心/触摸反应；additive=false 保证每帧从绑定姿态重算，不会累加。
   * mask 默认手部组件掩码，非手部动作（脊柱/腿）必须显式传入自己的掩码。
   */
  applyMotion(id: string, elapsedMs: number, weight = 1, offsetMs = 0, mask: BoneMask = HAND_MASK): number {
    if (weight <= 0) return 0;
    const motion = this.motions.get(id);
    if (!motion) return 0;
    const written = this.motionApplier.apply(motion, elapsedMs, weight, offsetMs, mask, this.frameYaw);
    if (this.motionApplier.degraded) this.armDegraded = this.motionApplier.degraded;
    return written;
  }
}
