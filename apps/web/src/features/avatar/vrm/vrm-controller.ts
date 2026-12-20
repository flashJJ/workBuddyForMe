'use client';

import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { AttentionTarget, InteractionKind, MotionSelectionContext } from '@wbfm/shared/schemas';
import type { ScreenDirection } from '../performance/attention/director';
import type { ExpressionTag } from '../expression/expression-parser';
import { MotionMixer, type MotionRotationConfig } from './vrm-motion-mixer';
import { VrmFaceLayer } from './vrm-face-layer';
import { VrmInteractionState, type InteractionPhase } from './vrm-interaction-state';
import { VrmPoseLayer } from './vrm-pose-layer';
import { VrmAmbient } from './overlay/vrm-ambient';
import { VrmTension } from './overlay/vrm-tension';
import { prepareVrmModel, VrmTailLayer } from './asset';
import type { MotionPoolEntry } from '../motion/motion-segments';
import type { VrmControllerLike } from './session/vrm-controller-like';
import { applyChibi, groundFeet } from './chibi/apply-chibi';
import { VrmFrameLedger } from './overlay/vrm-frame-ledger';
import { VrmHandSettle } from './vrm-hand-settle';
import { VrmPoseTrace } from './vrm-pose-trace';
import { VrmSeatControls, type SitResult } from './overlay/seating/vrm-seat-controls';
import type { WindowEdgeSeatPose } from '../animation/seating';
import { spatialDebugSnapshot } from './pose-trace-wiring';
import { collectNormalizedBones } from './norm-bones';
import { VrmPropLayer } from './props/vrm-prop-layer'; import type { StagePropPlacement } from './props/prop-asset'; import type { PropRegistry } from './props/prop-manifest';
import type { MotionContent } from '../animation'; import { motionUsesHand } from './motion-hand';
import { VrmDirectivePlayer } from './runtime/vrm-directive-player';
import { playVrmTapReaction } from './runtime/vrm-tap-reaction';
import { updateVrmFrame } from './runtime/vrm-frame-runtime';
import { RoamingGaitLayer } from '../animation/locomotion/roaming/roaming-gait-layer';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';

export type { MotionRotationConfig } from './vrm-motion-mixer';
export type { VrmControllerLike } from './session/vrm-controller-like';

/**
 * VrmController：VRM 渲染运行时门面。
 * 接口对齐 Live2dController（setGaze/tap/setLipLevel/setExpression）
 * + TouchControllerLike（playSquash/flashExpression），
 * 这样 PetStage 的 controllerRef 传递链路不需要任何改动。
 *
 * 职责已按行为轴外迁给三个协作者（本类只保留编排 + 公开 API 转发）：
 * - `MotionMixer`  动作池 / 单 mixer / 待机轮播 / 一次性手势 / primeForFit 采样
 * - `VrmFaceLayer` 常驻表情 + 临时表情 + 口型 + 眨眼
 * - `VrmPoseLayer` squash 形变 + 头部叠加（gaze/点击/wiggle/交互微倾）+ 呼吸与身体微摆
 * - `VrmInteractionState` 三段式阶段机（只产出阶段与微倾角度）
 *
 * update 顺序：interaction → mixer/capture → advance/orientation → squash/flash → head → body/props → vrm.update → face/lip/blink/morph → render。
 */
export class VrmController implements VrmControllerLike {
  private readonly vrm: VRM;
  /** 当前实例的真实 VRM 版本，供能力目录按 rig 过滤，不根据模型 ID 猜测。 */
  get rig(): 'vrm0' | 'vrm1' { return this.vrm.meta.metaVersion === '0' ? 'vrm0' : 'vrm1'; }
  /** v7.7：只读头部/相机投影，供屏幕目标方向解析；不写骨骼。 */
  get attentionView(): { vrm: VRM; camera: THREE.PerspectiveCamera } {
    return { vrm: this.vrm, camera: this.camera };
  }
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly clock: THREE.Clock;
  private readonly mixer: MotionMixer;
  private readonly directivePlayer: VrmDirectivePlayer;
  private readonly face: VrmFaceLayer;
  private readonly pose: VrmPoseLayer; private readonly props: VrmPropLayer; private readonly seats: VrmSeatControls;
  private readonly tail: VrmTailLayer;
  private readonly roaming: RoamingGaitLayer;
  private roamingMotion: PetRoamingMotionState | null = null;
  private readonly interaction = new VrmInteractionState();
  private lastPhase: InteractionPhase = 'idle';
  private readonly handSettle = new VrmHandSettle();
  /** 环境微行为计时（眨眼 / 点头 / 歪头 / 瞥视） */
  private readonly ambient = new VrmAmbient(
    () => this.face.triggerBlink(),
    (kind) => this.pose.playGesture(kind),
  );
  /** T2.6：自然度张力，跟随交互状态平滑变化（见 Step 0.6） */
  private readonly tension = new VrmTension();
  /** 帧台账：区域 → 写者/优先级/意图（只记录，不拦截） */
  private readonly frames: VrmFrameLedger;
  readonly poseTrace = new VrmPoseTrace();
  private sleeping = false;
  private faceAway = false;
  private disposed = false;
  constructor(
    vrm: VRM,
    gltfAnimations: THREE.AnimationClip[] | undefined,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    /** 动作池（内置 + 已导入 VRMA）；空数组/undefined 时退回模型内嵌 clip 或程序化姿态 */
    motionPool?: MotionPoolEntry[] | null,
    rotationConfig?: MotionRotationConfig | null,
    /** v4.0 M4：本次会话的动效内容快照；缺省使用内置表 */
    motionContent?: MotionContent, propRegistry?: () => PropRegistry,
  ) {
    this.vrm = vrm;
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.clock = new THREE.Clock();

    // 资产兜底：布料双面 + 重复弹簧冻结（必须在首次 update 之前）
    prepareVrmModel(vrm);

    // 初始化 normalized bone（只读，供 gaze/wiggle 叠加用）
    vrm.update(0.016);
    const normBones = collectNormalizedBones(vrm);

    this.pose = new VrmPoseLayer(vrm, normBones, motionContent);
    this.roaming = new RoamingGaitLayer(vrm, camera, renderer.domElement?.clientHeight ?? 481);
    this.roaming.recapture();
    this.pose.attachPoseTrace(this.poseTrace);
    this.frames = new VrmFrameLedger(this.pose);
    this.face = new VrmFaceLayer(vrm);
    this.tail = new VrmTailLayer(vrm);
    this.mixer = new MotionMixer(vrm, gltfAnimations, motionPool, rotationConfig);
    this.directivePlayer = new VrmDirectivePlayer(
      this.mixer,
      () => this.disposed ? null : this.vrm,
      () => vrm.meta.metaVersion === '0' ? 'vrm0' : 'vrm1',
    );
    this.props = new VrmPropLayer(vrm, scene, (pose, hand) => this.pose.applyPropHold(pose, hand), undefined, propRegistry);
    this.seats = new VrmSeatControls(vrm, this.props, this.pose);
    this.props.onTrace = (kind, detail) => this.poseTrace.event(kind, detail);
    this.props.onSeatReleased = (id) => this.seats.onPropReleased(id);
  }

  // ======= VrmControllerLike 公开方法 =======

  /** 注入待机动作轮播配置（开关 + 间隔秒数） */
  setRotationConfig(config: MotionRotationConfig): void {
    this.mixer.setRotationConfig(config);
  }

  /** v2.2：注入状态驱动挑选输入（情绪档位 + 关系等级）；由 VrmCanvas 每帧同步 */
  setMotionPreference(preference: MotionSelectionContext): void {
    if (this.disposed) return;
    this.mixer.setPreference(preference);
  }

  /** 从动作池随机换一个 ≠ 当前的待机动作 */
  rotateIdleMotion(): boolean {
    return this.mixer.rotateIdleMotion();
  }

  /** fitVrmToCamera 后重新捕获基础变换（squash / 呼吸叠加的基准） */
  captureBaseScale(fromFit = false): void { this.pose.captureBase(fromFit); this.roaming.recapture(); }
  /** v6.11：表演缩放（相对取景基准；1 = 常规；场景结束由适配器回落） */ setScale(multiplier: number, options?: { durationMs?: number }): void { if (!this.disposed) this.pose.setPerformanceScale(multiplier, options?.durationMs); } get performanceScale(): number { return this.pose.performanceScale; }
  /** fitVrmToCamera 之前调：采样整个动作池的包围盒并集给取景用 */
  primeForFit(): { min: THREE.Vector3; max: THREE.Vector3 } | null { return this.poseTrace.primeForFit(() => this.mixer.primeForFit()); }

  startInteraction(kind: InteractionKind): void { if (!this.disposed) { this.seats.cancelSequence('touch'); this.interaction.start(kind); } }

  endInteraction(_kind?: InteractionKind): void {
    if (this.disposed) return;
    // 关键：三段式收尾时强制取消临时表情，否则 ActionChain 的 flashExpression 会独立挂着不走
    if (this.interaction.end()) this.face.clearFlash();
  }

  playSquash(): void { if (!this.disposed) this.pose.playSquash(); }

  flashExpression(tag: ExpressionTag, durationMs: number, intensity: 1 | 2 | 3 = 2): void {
    if (this.disposed) return;
    this.face.flashExpression(tag, durationMs, intensity);
  }
  clearFlash(): void { if (!this.disposed) this.face.clearFlash(); }
  setGaze(nx: number, ny: number): void {
    if (this.disposed) return;
    this.pose.setGaze(nx, ny);
  }

  /** v3.0 P1：睡眠/唤醒（闭眼、低头、动作减速、待机轮播暂停） */
  setSleeping(sleeping: boolean): void {
    if (this.disposed) return;
    this.sleeping = sleeping; if (sleeping) this.seats.cancelSequence('sleep');
    // 唤醒后重新排期，避免把睡眠时长一次性补成「立刻做动作」
    if (!sleeping) this.ambient.reset();
    this.pose.setSleeping(sleeping);
    this.face.setSleeping(sleeping);
    this.mixer.setSleeping(sleeping);
  }
  /** v3.5：久无交互背对 / 被交互转回（只影响 VRM；Live2D 无此 API） */
  setFaceAway(away: boolean): void { if (this.disposed) return; this.faceAway = away; this.pose.setFaceAway(away); }
  /** v7.8 Task 5：主进程漫游移动状态（每帧由 use-pet-roaming-motion 经 ref 送入） */
  setRoamingMotion(state: PetRoamingMotionState | null): void { if (!this.disposed) this.roamingMotion = state; }
  get roamingDebug(): ReturnType<RoamingGaitLayer['snapshot']> { return this.roaming.snapshot(); }
  setAttentionTarget(target: AttentionTarget, resolver?: (target: AttentionTarget, now: number) => ScreenDirection | null): boolean {
    if (this.disposed || !this.pose.setAttentionTarget(target, resolver)) return false;
    this.pose.setFaceAway(this.faceAway); return true;
  }
  clearAttention(source?: AttentionTarget['source']): void {
    if (this.disposed) return;
    this.pose.clearAttention(source);
    if (!source) this.pose.setFaceAway(this.faceAway);
  }
  spatialDebug(): Record<string, unknown> { return { ...spatialDebugSnapshot(this.pose), faceAway: this.faceAway, ambient: this.ambient.debug, directiveFrames: this.frames.frameAssociations }; }
  /** v7.7 仅 dev 探针：注入非零 root yaw；生产拒绝。 */ setDevRootYaw(yaw: number | null): boolean { return !this.disposed && process.env.NODE_ENV !== 'production' && this.pose.setDevRootYaw(yaw); }
  setScriptBusy(busy: boolean): void { if (!this.disposed) this.pose.setScriptBusy(busy); } setStageStance(on: boolean): void { if (!this.disposed) this.pose.setStageStance(on); }
  /** 舞台相对位置朝向：左右角色向内微转（弧度，0 = 正向） */
  setStageFacing(yaw: number): void { if (this.disposed) return; this.seats.cancelSequence('stage-facing'); this.pose.setFacing(yaw); }
  moveStageTo(target: { x: number; z: number }, options?: { durationMs?: number }): void { if (this.disposed) return; this.seats.cancelSequence('external-move'); this.pose.stageMove.moveTo(target, options?.durationMs); }
  /** 桌宠窄窗边界；舞台不设置，保留完整米制走位范围 */ setStageMoveBounds(bounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null): void { if (!this.disposed) this.pose.stageMove.setBounds(bounds); }
  stopStageMove(): void { if (!this.disposed) { this.seats.cancelSequence('stop-move'); this.pose.stageMove.stop(); } } moveRevision(): number { return this.pose.stageMove.currentRevision; }
  stopMoveIfRevision(revision: number): boolean { return !this.disposed && this.pose.stageMove.stopIfRevision(revision); } get stageMove(): Readonly<{ x: number; z: number }> { return this.pose.stageMove.point; } setRaised(raised: boolean): void { if (this.disposed) return; if (raised) this.seats.cancelSequence('user-drag'); this.pose.setRaised(raised); }
  /** M0c：播放/停止 L3 分层行为（behavior.*），enter/loop/exit 由动效库单时钟推进 */
  playBehavior(id: string): boolean { if (this.disposed) return false; this.seats.cancelSequence('behavior'); return this.pose.playBehavior(id); }
  /** 场景 cue：强制接管，清空排队行为，避免连续点击拥塞 */
  playBehaviorNow(id: string): boolean { if (this.disposed) return false; this.seats.cancelSequence('behavior'); return this.pose.playBehaviorNow(id); }
  stopBehavior(id?: string, clearQueue = false): boolean { return !this.disposed && this.pose.stopBehavior(id, clearQueue); }
  /** 旧窗沿/桌沿与真实座椅共用姿态层；null 恢复站立 */ setSeat(mode: 'sill' | 'desk' | null): void { if (!this.disposed) { this.seats.cancelSequence('legacy-seat'); this.seats.clearSeatTarget(); this.pose.setSeat(mode ? { mode } : null); } }
  /** v7.11 Task 4：主进程窗口边缘锚点（顶框坐/侧边受控靠）；null 在冻结淡出时限内交还站立 */ setWindowEdgeAnchor(pose: WindowEdgeSeatPose | null): void { if (!this.disposed) { this.seats.cancelSequence('window-edge'); this.pose.setWindowEdgeAnchor(pose); } }
  sitOnProp(id: string): SitResult { return this.disposed ? { ok: false, reasons: ['disposed'] } : this.seats.sitOnProp(id); }
  sitOnDebug(y: number, floor: number, z?: number): SitResult { return this.disposed ? { ok: false, reasons: ['disposed'] } : this.seats.sitOnDebug(y, floor, z); }
  /** S2：走近入座；失败原因见 seatDebug.sequence */ sitAtProp(idOrInstance: string): SitResult { return this.disposed ? { ok: false, reasons: ['disposed'] } : this.seats.sitAt(idOrInstance); }
  standUp(): void { if (!this.disposed) this.seats.standUp(); } standUpIfRevision(revision: number): boolean { return !this.disposed && this.seats.standUpIfRevision(revision); } get seatDebug(): Record<string, unknown> { return this.seats.debug; }

  /** v3.0 P4：Q 版骨架缩放（关闭即还原） */
  setChibi(on: boolean): void { if (this.disposed) return; this.seats.cancelSequence('chibi'); applyChibi(this.vrm, on); this.pose.refreshSeating(); this.captureBaseScale(); }  /** v3.0 P4：Q 版缩腿后按当前骨架把脚底重新贴地（坐姿交给座位下沉） */
  alignFeetToGround(): void {
    if (!this.disposed && !this.pose.seated) groundFeet(this.vrm);
  }

  /** M0d T2.2：语义表情预览（dev 面板）；null 释放所有通道 */
  setMorphChannels(channels: Record<string, number> | null): void { if (!this.disposed) this.pose.setMorphChannels(channels); }
  /** 帧台账：区域 → 写者/优先级/意图（dev 排查越改越乱用） */
  get frameDebug() { return this.frames.snapshot; } /** v6.9.2：当前行为 id（场景道具绑定用） */ get behaviorId(): string | null { return this.pose.behavior.id; }
  attachProp(id: string, on = true, signal?: AbortSignal): Promise<boolean> { return this.disposed ? Promise.resolve(false) : on ? this.props.attach(id, signal) : Promise.resolve(this.props.detach(id)); }
  showProp(id: string, on = true, signal?: AbortSignal): Promise<boolean> { return this.disposed ? Promise.resolve(false) : on ? this.props.show(id, signal) : Promise.resolve(this.props.hide(id)); }
  useProp(id: string): boolean { return !this.disposed && this.props.use(id); } syncStageProps(placements: readonly StagePropPlacement[]): void { if (!this.disposed) this.props.syncStage(placements); } syncStageScene(owner: string, placements: readonly StagePropPlacement[] | null): void { if (!this.disposed) this.props.syncStageScene(owner, placements); }
  /** 点击触发：先播触摸反应；无 VRMA 手势时用内部 MOTION 兜底 */
  tap(): void {
    if (this.disposed) return;
    playVrmTapReaction({
      playReaction: (id) => this.pose.playReaction(id),
      motionDuration: (id) => this.pose.motionDuration(id),
      playReactionTimed: (id, duration) => this.pose.playReaction(id, duration),
      poolSize: this.mixer.poolSize,
      playRandomGesture: () => this.mixer.playRandomGesture(),
      playGesture: (id) => this.pose.playGesture(id),
      nudgeHead: () => this.pose.nudgeHead(),
      blink: () => this.face.triggerBlink(),
    });
  }
  /** U3-3b：只读持物状态；VRMA 由帧运行时按持物手 BoneMask 与 prop:hold 融合，不再整项跳过。 */
  getHandProp(): { hand: 'left' | 'right' | 'both' } | null {
    return this.disposed ? null : this.props.hold;
  }
  /** P8 桥接点 3：剧本动作专用槽（全身体，独立于触摸反应）；返回 false = 未注册 */
  playScriptMotion(id: string, options?: { loop?: boolean; fadeMs?: number }): boolean {
    const hold = this.props.hold;
    return !this.disposed && !(hold && motionUsesHand(id, hold.hand)) && this.pose.playScriptMotion(id, options);
  }
  stopScriptMotion(id?: string): boolean {
    if (this.disposed) return false;
    if (id?.startsWith('vrma:')) return this.directivePlayer.stop(id);
    const stoppedClip = id === undefined ? this.directivePlayer.stop() : false;
    return this.pose.stopScriptMotion(id) || stoppedClip;
  }
  /** U2-2：程序化动作完成回执；非 loop 等自然结束/停止，loop 启动即返回。 */
  playScriptMotionDirective(id: string, options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; requestKey?: string }) {
    const hold = this.props.hold;
    if (this.disposed) return Promise.resolve({ ok: false as const, reason: 'unsupported' as const, detail: 'VRM 已销毁' });
    if (hold && motionUsesHand(id, hold.hand)) return Promise.resolve({ ok: false as const, reason: 'unsupported' as const, detail: `动作 ${id} 被持物手占用` });
    return this.pose.playScriptMotionDirective(id, options);
  }

  playVrmaDirective(id: string, requestKey: string, options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; purpose?: 'story' | 'preview' }) {
    return this.disposed
      ? Promise.resolve({ ok: false as const, reason: 'unsupported-rig', detail: 'VRM 已销毁' })
      : this.directivePlayer.play(id, requestKey, options);
  }

  stopVrmaDirective(requestKey?: string): boolean {
    return !this.disposed && this.directivePlayer.stop(requestKey);
  }
  /** v4.0：内容包姿势预览（限时叠加）；clearPose 按 id 匹配。 */
  playPose(id: string, holdMs = 2400): boolean { return !this.disposed && this.pose.playPose(id, holdMs); }
  clearPose(id?: string): void { if (!this.disposed) this.pose.clearPose(id); }
  setLipLevel(level: number): void { if (!this.disposed) this.face.setLipLevel(level); }
  setExpression(tag: ExpressionTag, intensity: 1 | 2 | 3 = 2): void { if (!this.disposed) this.face.setExpression(tag, intensity); }
  /** 注意：renderer 和 scene 的 dispose 由 vrm-canvas.tsx 的 disposeVrm 统一处理 */
  dispose(): void { if (this.disposed) return; this.disposed = true; this.roaming.dispose(); this.directivePlayer.dispose(); this.seats.dispose(); this.mixer.dispose(); this.props.dispose(); }
  update(speaking: boolean, getLevel: () => number, listening = false): void {
    if (this.disposed) return;
    const dt = Math.min(0.1, this.clock.getDelta());
    updateVrmFrame({
      dt, t: this.clock.elapsedTime, speaking, listening, getLevel,
      sleeping: this.sleeping, faceAway: this.faceAway, raised: this.pose.raised,
      interaction: this.interaction, mixer: this.mixer, pose: this.pose, face: this.face,
      frames: this.frames, handSettle: this.handSettle, ambient: this.ambient,
      tension: this.tension, props: this.props, seats: this.seats, tail: this.tail,
      poseTrace: this.poseTrace, camera: this.camera, vrm: this.vrm,
      roaming: this.roaming, roamingMotion: this.roamingMotion,
      renderer: this.renderer, scene: this.scene, currentPhase: this.lastPhase,
      setLastPhase: (phase) => { this.lastPhase = phase; },
    });
  }
}
