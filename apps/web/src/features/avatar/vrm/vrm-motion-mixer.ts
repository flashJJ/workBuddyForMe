import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { meetsLevelGate, type MotionSelectionContext } from '@wbfm/shared/schemas';
import { entryLoopClip, groupMotionEntries, type MotionEntry, type MotionPoolEntry } from '../motion/motion-segments';
import {
  allEntryClips,
  clipAnimatesArms,
  clipCoversArms,
  crossFadeLoopAction,
  embeddedSingleEntry,
  selectEmbeddedClips,
  startLoopAction,
} from '../motion/motion-clips';
import { HoldMotionScheduler } from '../motion/motion-hold';
import { DirectiveActionChannel } from '../motion/directive/directive-action-channel';
import { IdleRotationScheduler, type IdleRotationConfig } from '../motion/motion-idle-rotation';
import { sampleAnimatedBounds } from '../motion/motion-fit-sampler';
import { cancelGestureAction, startGestureAction } from '../motion/gesture-action';

/** 待机动作轮播配置（公开名称保持兼容） */
export type MotionRotationConfig = IdleRotationConfig;

/**
 * 动作池 + 单 mixer 协作者（由 VrmController 外迁）。
 *
 * 动作模型：**单一 mixer + 动作条目池**。
 * - 动作池 = 内置 daiji + 全部已导入 VRMA（由 vrm-canvas 的 loadMotionPool 组装成
 *   `MotionPoolEntry[]`，再按 `entryKey` 聚合成 `MotionEntry[]`）。
 * - `currentIdleEntry` 是池内当前循环播放的条目；`rotateIdleMotion()` 随机换一条（crossFade）。
 * - `playRandomGesture()/playGestureClip()` 从池里播一次性动作（LoopOnce → 播完回待机）。
 * - **v2.2 M1 段调度**：长按三段式（A → B → C）外迁给 `HoldMotionScheduler`。
 * 只用单 mixer 是必须的：两个 mixer 会争同一批 normalized bone，权重无法混合。
 *
 * 本类只负责「哪条 clip 在播」，不碰骨骼叠加层与表情层（那由 VrmPoseLayer / VrmFaceLayer 管）。
 */
export class MotionMixer {
  private readonly vrm: VRM;
  private readonly armTrackNodes: string[];
  private readonly mixer: THREE.AnimationMixer;
  /** 动作条目池（初始待机排首位）；空池时退回模型内嵌 clip / 程序化姿态 */
  private entries: MotionEntry[];
  private readonly tapClip: THREE.AnimationClip | null;
  private currentIdleEntry: MotionEntry | null = null;
  /** 当前循环播放的待机 action（长按/手势期间保留引用，用于回待机） */
  private currentIdleAction: THREE.AnimationAction | null = null;
  /** 正在播的一次性手势 action（非 null 时不打断轮播） */
  private gestureAction: THREE.AnimationAction | null = null;
  /** 显式 directive VRMA；与触摸 gesture 分开，停止不能互相误杀。 */
  private readonly directive: DirectiveActionChannel;
  private readonly hold: HoldMotionScheduler;
  /** v2.2 状态驱动挑选输入（情绪档位 + 关系等级）；由 VrmController 每帧同步 */
  private readonly rotation = new IdleRotationScheduler();
  private sleeping = false; // v3.0 P1：睡眠时减速动作并暂停轮播

  constructor(
    vrm: VRM,
    gltfAnimations: THREE.AnimationClip[] | undefined,
    /** 动作池（内置 + 已导入 VRMA）；空数组/undefined 时退回模型内嵌 clip 或程序化姿态 */
    motionPool?: MotionPoolEntry[] | null,
    rotationConfig?: MotionRotationConfig | null,
  ) {
    this.vrm = vrm;
    this.armTrackNodes = ['leftUpperArm', 'rightUpperArm']
      .map((name) => vrm.humanoid?.getNormalizedBoneNode(name as never)?.name)
      .filter((name): name is string => typeof name === 'string');
    // 单 mixer：优先复用 three-vrm 自带的（已绑定正确的 root）
    const existing = (vrm as unknown as { animationMixer?: THREE.AnimationMixer }).animationMixer;
    const root = vrm.humanoid?.normalizedHumanBonesRoot ?? vrm.scene;
    this.mixer = existing ?? new THREE.AnimationMixer(root);
    this.mixer.addEventListener('finished', this.onActionFinished);
    if (rotationConfig) this.setRotationConfig(rotationConfig);

    const embedded = selectEmbeddedClips(gltfAnimations ?? []);
    this.tapClip = embedded.tapClip;
    this.entries = groupMotionEntries(motionPool ?? []);
    // 无动作池（也未导入）时把模型内嵌 idle clip 当成单段条目，避免整只走程序化
    if (this.entries.length === 0 && embedded.idleClip) {
      this.entries = [embeddedSingleEntry(embedded.idleClip)];
    }
    this.hold = new HoldMotionScheduler({
      mixer: this.mixer,
      getIdleAction: () => this.currentIdleAction,
      returnToIdle: (from) => this.returnToIdle(from),
    });
    this.directive = new DirectiveActionChannel(
      this.mixer,
      () => this.currentIdleAction,
      (from) => this.returnToIdle(from),
    );

    const first = this.entries[0] ?? null;
    if (first) this.startIdleLoop(first);
  }

  /** 是否无任何 clip 可用（VrmController 据此走程序化姿态） */
  get usesProceduralPose(): boolean { return this.currentIdleEntry === null; }

  /** 当前待机 clip 自带手臂动画（自带时垂臂层让位） */
  get idleClipAnimatesArms(): boolean { return this.currentIdleEntry ? clipAnimatesArms(this.currentIdleEntry.loopClip, this.armTrackNodes) : false; }

  /** 动作条目数 */
  get poolSize(): number { return this.entries.length; }
  /** v7.13：点击动作池可选的已导入动作条目（只读）；v7.14 仅保留覆盖双上臂轨道的条目，避免无臂 clip 露出 T-pose */
  get gestureEntries(): readonly MotionEntry[] { return this.armTrackNodes.length < 2 ? this.entries : this.entries.filter((entry) => clipCoversArms(entry.loopClip, this.armTrackNodes)); }

  /** v7.14：当前手势/显式动作是否占用双臂（无臂轨道或头-only 动作不压制垂臂层） */
  get gestureControlsArms(): boolean { if (this.directive.hasClip) return true; if (!this.gestureAction) return false; return this.armTrackNodes.length < 2 ? true : clipCoversArms(this.gestureAction.getClip(), this.armTrackNodes); }
  /** v7.14：当前主导 clip 是否自带手臂动画（手势优先，否则沿用待机判定） */
  get activeClipAnimatesArms(): boolean { if (!this.gestureAction) return this.idleClipAnimatesArms; if (this.armTrackNodes.length < 2) return true; const clip = this.gestureAction.getClip(); return clipCoversArms(clip, this.armTrackNodes) && clipAnimatesArms(clip, this.armTrackNodes); }

  /** 当前待机 clip 名（调试钩子用） */
  get idleClipName(): string | null { return this.currentIdleEntry?.loopClip.name ?? null; }

  /** 是否正在播一次性手势或显式 directive */
  get hasGesture(): boolean { return this.gestureAction !== null || this.directive.hasClip; }

  get hasDirectiveClip(): boolean { return this.directive.hasClip; }
  get directiveClipId(): string | null { return this.directive.clipKey; }
  get directiveMotionId(): string | null { return this.directive.motionId; }
  get directiveClipName(): string | null { return this.directive.clipName; }

  /** 是否正在长按段调度中 */
  get isHolding(): boolean {
    return this.hold.isHolding;
  }

  /** 当前在播的 clip 名（长按 > 手势 > 待机；调试与测试用） */
  get currentClipName(): string | null {
    const action = this.hold.currentAction ?? this.gestureAction ?? this.currentIdleAction;
    return action?.getClip().name ?? null;
  }

  /** 注入待机动作轮播配置（开关 + 间隔秒数，越界回落默认） */
  setRotationConfig(config: MotionRotationConfig): void { this.rotation.setConfig(config); }

  /** v2.2：注入状态驱动挑选输入（情绪档位 + 关系等级）；由 VrmController 每帧同步 */
  setPreference(preference: MotionSelectionContext): void {
    this.rotation.setPreference(preference);
  }

  /** 推进 mixer 时间轴（每帧 Step 1） */
  update(dt: number): void { this.mixer.update(dt); }

  /** v3.0 P1：睡眠时把动作放慢到 0.2 倍，保留呼吸/微动但不做新动作 */
  setSleeping(sleeping: boolean): void {
    this.sleeping = sleeping;
    this.mixer.timeScale = sleeping ? 0.2 : 1;
  }

  /** 到点随机换一个待机动作（手势/长按/睡眠期间跳过，避免打断） */
  tickRotation(dt: number): void {
    const due = this.rotation.tick(dt, {
      sleeping: this.sleeping,
      blocked: Boolean(this.gestureAction || this.directive.hasClip || this.hold.isHolding),
      entryCount: this.entries.length,
    });
    if (due) this.rotateIdleMotion();
  }

  /** 从条目池按「情绪档位 + 关系门槛」换一个 ≠ 当前的待机动作；手势/长按中不打断 */
  rotateIdleMotion(): boolean {
    if (this.gestureAction || this.directive.hasClip || this.hold.isHolding) return false;
    const current = this.currentIdleAction;
    const next = this.rotation.pickNext(this.currentIdleEntry, this.entries);
    if (!next || !current) return false;

    this.currentIdleAction = crossFadeLoopAction(this.mixer, current, entryLoopClip(next), 0.55, true);
    this.currentIdleEntry = next;
    return true;
  }

  /** 从条目池随机播一条一次性动作；池空（且无内嵌 tap clip）时返回 false 交给调用方回落 */
  playRandomGesture(): boolean {
    const entry = this.entries[Math.floor(Math.random() * this.entries.length)] ?? null;
    const clip = entry?.loopClip ?? this.tapClip;
    return clip ? this.playGestureClip(clip) : false;
  }

  // ======= v2.2 M1：长按三段式（A → B → C，委托 HoldMotionScheduler） =======

  /** 进入长按：播入场段 A（缺 A 直接进循环段）；手势播放中不打断，返回是否真的开始 */
  beginHoldMotion(rng: () => number = Math.random): boolean {
    if (this.gestureAction || this.directive.hasClip) return false;
    const eligible = this.entries.filter((entry) =>
      meetsLevelGate(entry, this.rotation.relationshipLevel()),
    );
    return this.hold.begin(eligible, rng);
  }

  /** 松手：播退场段 C（缺 C 直接回待机） */
  endHoldMotion(): void {
    this.hold.end();
  }

  /** fitVrmToCamera 之前调：采样**动作池里每一条 clip** 全程包围盒并集返回给 fit 取景 */
  primeForFit(): { min: THREE.Vector3; max: THREE.Vector3 } | null {
    const prevAction = this.currentIdleAction;
    prevAction?.stop();
    const bounds = sampleAnimatedBounds(this.mixer, this.vrm, allEntryClips(this.entries));
    if (prevAction) {
      prevAction.reset();
      prevAction.setLoop(THREE.LoopRepeat, Infinity);
      prevAction.play();
    }
    return bounds;
  }

  onDirectiveSettled(listener: (requestKey: string, reason: 'completed' | 'stopped') => void): () => void {
    return this.directive.onSettled(listener);
  }

  dispose(): void {
    this.mixer.removeEventListener('finished', this.onActionFinished);
    this.directive.dispose();
    this.mixer.stopAllAction();
  }

  /** 初始待机：循环播条目的循环段 */
  private startIdleLoop(entry: MotionEntry): void {
    this.currentIdleAction = startLoopAction(this.mixer, entryLoopClip(entry));
    this.currentIdleEntry = entry;
  }

  /** 一次性 action 播完的回调：手势回待机 / 长按段交给调度器 */
  private readonly onActionFinished = (event: { action?: THREE.AnimationAction }): void => {
    const action = event.action;
    if (!action) return;
    if (action === this.gestureAction) {
      this.returnToIdle(action);
      return;
    }
    this.hold.handleFinished(action);
  };

  /** 从条目池播一次手势；播完由 onActionFinished 回到待机（v7.13 点击动作池按条目 clip 指定播放） */
  playGestureClip(clip: THREE.AnimationClip): boolean {
    if (this.directive.hasClip) return false;
    const action = startGestureAction({ mixer: this.mixer, idleAction: this.currentIdleAction, previousGesture: this.gestureAction, clip });
    if (action === this.currentIdleAction) this.currentIdleAction = action;
    this.gestureAction = action;
    return true;
  }
  /** v7.14：取消一次性手势并平滑回待机（叠加反应/程序化手势抢占时调用，防动作串在同一骨骼） */
  cancelGesture(fadeSeconds?: number): void { const gesture = this.gestureAction; if (!gesture) return; this.gestureAction = null; cancelGestureAction({ idleAction: this.currentIdleAction, gesture, fadeSeconds }); }
  /** v7.14 隐藏风险加固：取消长按段调度并回待机（慢点击/长按与点击反应互斥，避免 A/B/C 与反应叠加） */
  cancelHold(fadeSeconds?: number): void { const action = this.hold.cancel(); if (action) cancelGestureAction({ idleAction: this.currentIdleAction, gesture: action, fadeSeconds }); }

  /** 显式 directive clip；requestKey 精确归属，assetId 供旧按 ID 清理。 */
  playDirectiveClip(
    requestKey: string,
    assetId: string,
    clip: THREE.AnimationClip,
    options: { loop?: boolean; fadeMs?: number } = {},
  ): boolean {
    this.directive.stop();
    const holdAction = this.hold.cancel();
    if (holdAction && holdAction !== this.currentIdleAction) {
      holdAction.fadeOut(0.15);
      holdAction.stop();
    }
    const touch = this.gestureAction;
    this.gestureAction = null;
    if (touch && touch !== this.currentIdleAction) {
      touch.fadeOut(0.15);
      touch.stop();
    }
    return this.directive.play(requestKey, assetId, clip, options);
  }

  /** key 命中 requestKey 或 assetId；二者都不传才停当前 directive。 */
  stopDirectiveClip(key?: string): boolean {
    return this.directive.stop(key);
  }

  /** 从一次性 action 回到待机循环 */
  private returnToIdle(from: THREE.AnimationAction | null): void {
    this.gestureAction = null;
    const idle = this.currentIdleAction;
    if (!idle) {
      from?.fadeOut(0.3);
      return;
    }
    idle.reset();
    idle.setLoop(THREE.LoopRepeat, Infinity);
    idle.setEffectiveWeight(1);
    idle.play();
    if (!from) return;
    if (from === idle) {
      // 手势/长按复用了待机 action：直接恢复循环即可
      idle.clampWhenFinished = false;
      return;
    }
    from.crossFadeTo(idle, 0.55, false);
  }
}
