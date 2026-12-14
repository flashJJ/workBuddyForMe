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
import { pickMotionGesture, pickTapGesture } from '../performance/gesture';
import type { MotionPoolEntry } from '../motion/motion-segments';
import type { VrmControllerLike } from './session/vrm-controller-like';
import { applyChibi, groundFeet } from './chibi/apply-chibi';
import { VrmFrameLedger } from './overlay/vrm-frame-ledger';
import { VrmHandSettle } from './vrm-hand-settle';
import { VrmPoseTrace } from './vrm-pose-trace';
import { VrmSeatControls, type SitResult } from './overlay/seating/vrm-seat-controls';
import { sampleControllerTrace, spatialDebugSnapshot } from './pose-trace-wiring';
import { collectNormalizedBones } from './norm-bones';
import { VrmPropLayer } from './props/vrm-prop-layer'; import type { StagePropPlacement } from './props/prop-asset'; import type { PropRegistry } from './props/prop-manifest';
import type { MotionContent } from '../animation'; import { motionUsesHand } from './motion-hand';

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
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly clock: THREE.Clock;
  private readonly mixer: MotionMixer;
  private readonly face: VrmFaceLayer;
  private readonly pose: VrmPoseLayer; private readonly props: VrmPropLayer; private readonly seats: VrmSeatControls;
  private readonly tail: VrmTailLayer;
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
    this.pose.attachPoseTrace(this.poseTrace);
    this.frames = new VrmFrameLedger(this.pose);
    this.face = new VrmFaceLayer(vrm);
    this.tail = new VrmTailLayer(vrm);
    this.mixer = new MotionMixer(vrm, gltfAnimations, motionPool, rotationConfig);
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
  captureBaseScale(fromFit = false): void { this.pose.captureBase(fromFit); }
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
  setAttentionTarget(target: AttentionTarget, resolver?: (target: AttentionTarget, now: number) => ScreenDirection | null): boolean {
    if (this.disposed || !this.pose.setAttentionTarget(target, resolver)) return false;
    this.pose.setFaceAway(this.faceAway); return true;
  }
  clearAttention(source?: AttentionTarget['source']): void {
    if (this.disposed) return;
    this.pose.clearAttention(source);
    if (!source) this.pose.setFaceAway(this.faceAway);
  }
  spatialDebug(): Record<string, unknown> { return spatialDebugSnapshot(this.pose); }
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
    const reacted = this.pose.playReaction('motion.react-flinch');
    if (!reacted && this.mixer.poolSize > 1 && this.mixer.playRandomGesture()) return;
    if (!reacted && this.playMotion(pickMotionGesture())) { this.face.triggerBlink(); return; }
    if (!reacted) this.pose.playGesture(pickTapGesture());
    this.pose.nudgeHead();
    this.face.triggerBlink();
  }
  /** 内部 MOTION 一次性回退（无 VRMA 手势时）；返回 false 表示动作不存在 */
  playMotion(id: string): boolean { const duration = this.pose.motionDuration(id); return duration > 0 && this.pose.playReaction(id, duration); }
  /** P8 桥接点 3：剧本动作专用槽（全身体，独立于触摸反应）；返回 false = 未注册 */
  playScriptMotion(id: string, options?: { loop?: boolean; fadeMs?: number }): boolean {
    const hold = this.props.hold;
    return !this.disposed && !(hold && motionUsesHand(id, hold.hand)) && this.pose.playScriptMotion(id, options);
  }
  stopScriptMotion(id?: string): boolean { return !this.disposed && this.pose.stopScriptMotion(id); }
  /** v4.0：内容包姿势预览（限时叠加）；clearPose 按 id 匹配。 */
  playPose(id: string, holdMs = 2400): boolean { return !this.disposed && this.pose.playPose(id, holdMs); }
  clearPose(id?: string): void { if (!this.disposed) this.pose.clearPose(id); }
  setLipLevel(level: number): void { if (!this.disposed) this.face.setLipLevel(level); }
  setExpression(tag: ExpressionTag, intensity: 1 | 2 | 3 = 2): void { if (!this.disposed) this.face.setExpression(tag, intensity); }
  /** 注意：renderer 和 scene 的 dispose 由 vrm-canvas.tsx 的 disposeVrm 统一处理 */
  dispose(): void { if (this.disposed) return; this.disposed = true; this.seats.dispose(); this.mixer.dispose(); this.props.dispose(); }
  // 核心 update（固定 10 步）。
  update(speaking: boolean, getLevel: () => number, listening = false): void {
    if (this.disposed) return;
    // 隐藏档恢复时避免巨大 dt 跳变；v6.18 上限 100ms，低帧率档不再慢放
    const dt = Math.min(0.1, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    this.interaction.tick(); // Step 0：InteractionState phase
    // Step 0.5：长按三段式阶段跃迁（loop 维持 / end 回待机）
    const phase = this.interaction.currentPhase;
    if (phase !== this.lastPhase) {
      if (phase === 'loop') this.mixer.beginHoldMotion();
      else if (phase === 'end') this.mixer.endHoldMotion();
      this.lastPhase = phase;
    }
    const state = { sleeping: this.sleeping, raised: this.pose.raised, touching: this.pose.reacting || this.interaction.currentPhase !== 'idle', behavior: this.pose.behavior.id !== null, speaking, faceAway: this.faceAway };
    this.pose.setLiveliness({ tension: this.tension.tick(dt, state) });
    this.pose.resetOverlayBones(); // Step 0.7：复位叠加骨骼
    this.pose.rememberFrame(); this.pose.restoreMixerFrame(); // 先缓存最终姿势，再撤销叠加，避免静止轨道污染 mixer
    this.mixer.update(dt); // Step 1：动作池 clip
    this.pose.captureMixerPose(); this.pose.advanceFrame(dt); // mixer 快照后只推进一次行为时钟
    this.mixer.tickRotation(dt); // Step 1.5：待机轮播
    // Step 2：squash；props.syncRoot 延后到本帧 root/stageMove 确定之后
    this.pose.applySquash();
    this.face.checkFlashExpiry(); // Step 3：flash 到期
    const procedural = this.mixer.usesProceduralPose;
    // 交互动作期间淡出视线，避免「头被掰过去」；Step 4 头部叠加
    const gazeWeight = this.mixer.hasGesture || this.interaction.isLooping ? 0.25 : 1;
    const propHold = this.props.hold;
    this.pose.prepareAttentionTurn({ now: Date.now(), dt, movementYaw: 0 });
    this.pose.freezeOrientation(t, dt, procedural, gazeWeight);
    // 剧本动作写入时裁掉持物手：prop:hold（优先级 20）高于 script（15），与台账 claim 同口径
    this.pose.applyHeadOverlay(t, procedural, dt, gazeWeight, propHold?.hand ?? null);
    const angles = this.interaction.overlayAngles();
    this.pose.applyInteractionAngles(angles.yaw, angles.pitch);
    // v3.0 P1：待机时把 A-pose 手臂收成自然下垂；clip 自带手臂动画时让位，手势/长按/被拎起/触摸反应/行为期间不干预
    const relaxable = !this.mixer.hasGesture && !this.interaction.isLooping && !this.pose.raised && !this.pose.reacting && !this.pose.seated && this.pose.behavior.id === null && this.pose.accent === null && this.pose.scriptMotion === null;
    const relaxWeight = !relaxable ? 0 : procedural ? 1 : this.mixer.idleClipAnimatesArms ? 0 : 1;
    this.frames.beginFrame({ procedural, gazeWeight, relaxWeight, accent: this.pose.accent, reaction: this.pose.reaction, propHold, scriptMotion: this.pose.scriptMotion });
    if (relaxWeight > 0 && this.frames.allows('idle:relax')) this.pose.relaxArms(relaxWeight, t); else if (relaxable && this.frames.allows('idle:relax')) this.pose.guardArmHang(t);
    const limbBlocked = this.sleeping || this.faceAway || this.pose.raised || this.pose.reacting || this.pose.seated || this.pose.previewing || this.pose.accent !== null || this.pose.behavior.id !== null || this.pose.scriptMotion !== null || this.mixer.hasGesture || this.interaction.currentPhase !== 'idle' || this.pose.stageMove.moving || propHold !== null;
    this.pose.applyBodyIdle(t, dt, this.interaction.isLooping, procedural, speaking);
    this.props.syncRoot(this.pose.propAnchor, this.pose.propScale);
    this.seats.updateSequence(dt * 1000);
    this.pose.applyStageLimbFidget(performance.now(), limbBlocked);
    // 手臂由 idle clip 驱动时也要补正残留腕 roll（见 vrm-hand-settle.ts）
    this.handSettle.update({ pose: this.pose, gesture: this.mixer.hasGesture, hasProp: propHold !== null, relaxable, relaxWeight });
    if (propHold && this.frames.allows('prop:hold')) this.pose.applyPropHold(propHold.pose, propHold.hand); this.frames.commit(performance.now());
    this.ambient.tick(performance.now(), { sleeping: this.sleeping, away: this.faceAway, speaking, listening,
      gestureBusy: this.mixer.hasGesture, scriptBusy: this.pose.scriptMotion !== null || this.pose.behavior.id !== null,
      interactionBusy: this.interaction.currentPhase !== 'idle' });
    // --- Step 5.9: 头颈合成限位（动作/颈压/视线/交互/呼吸全部写完后再统一裁剪）---
    this.pose.clampHeadComposite();
    sampleControllerTrace(this.poseTrace, this.pose, this.camera, { t, dt, propHold }); // pose 提供 orientationFrame/bodyYaw
    // Step 6：normalized → raw/mesh + SpringBone（骨骼已在 Step 4 写好）
    this.vrm.update(dt);
    // 非 humanoid 且未配 SpringBone 的尾巴：程序化小幅摆动
    this.tail.update(t); this.props.update(dt * 1000);

    this.face.applyExpressionLayer(speaking, dt, this.pose.stageStanceEnabled); // Step 7：表情
    this.face.applyLipSync(speaking, getLevel, dt); // Step 8：口型 aa

    this.face.applyBlink(dt, listening); // Step 9：程序化眨眼

    // --- Step 9.5: 行为语义表情（T2.2）---
    // 放在 vrm.update 与表情层之后：只写 binding 的非保留通道，下一帧 preset 会重新应用
    this.pose.applyMorph();

    // --- Step 10: render ---
    this.renderer.render(this.scene, this.camera);
  }
}
