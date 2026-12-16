/**
 * v7.8 Task 2/3：隔离步态工装（仅 dev/CDP）。additive:false 独立姿态：
 * 每帧先把 owned 骨恢复为捕获基线，再写绝对目标；不修改 Skeleton REST、
 * VrmController 循环、mask、坐姿/持物或 scene 变换。Task 3 增加 pose.yaw
 * 模型朝向映射、兼容性 owned 集合与手动步进接口（manualStep）。
 */
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import {
  captureGaitRig, GAIT_WORKBENCH_NODE_NAMES, type CapturedGaitRig, type GaitWorkbenchNodeKey,
} from './locomotion-workbench-capture';
import {
  applyGaitPose, resetOwnedBaseline, restoreOwnedPose, snapshotOwnedPose,
  type GaitPoseSnapshot,
} from './locomotion-workbench-pose';
import {
  resolveLocomotionOwnership, type LocomotionOwnership, type LocomotionStubActivity,
} from './compat/ownership';
import {
  createGaitProfile, createGaitState, stepGaitState,
  type GaitCommand, type GaitProfile, type GaitState,
} from './gait-trajectory';

export const GAIT_WORKBENCH_SCHEMA = '7.8-gait-workbench-v1';

export interface GaitWorkbenchRenderBridge {
  /** 控制器已消耗的模拟时钟；用于对齐产品 30fps 更新而无重复渲染。 */
  elapsed(): number | null;
  /** 把 normalized 姿态同步到 raw/springbone（vrm.update(0)）。 */
  update(dt: number): void;
  render(): void;
}

export interface GaitWorkbenchSnapshot {
  schema: typeof GAIT_WORKBENCH_SCHEMA;
  active: boolean;
  applyMode: 'additive:false-baseline-reset';
  frameCount: number;
  atSeconds: number | null;
  phase: number | null;
  speed: number | null;
  yaw: number | null;
  degradedFrames: number;
  errors: number;
  lastDegradedReason: string | null;
  kneeBendDeg: { left: number | null; right: number | null };
  rest: {
    hashBefore: string | null; hashNow: string | null; hashAfter: string | null;
    beforeEqualsNow: boolean | null; unchanged: boolean | null;
  };
  baselineRestored: boolean | null;
  touchedBones: number;
  support: { left: boolean; right: boolean } | null;
  renderMode: 'default' | 'single-pass';
  compatibility: {
    upperBodyYielded: boolean;
    activeStubs: string[];
    ownedBones: string[];
  };
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export class GaitWorkbench {
  private captured: CapturedGaitRig | null = null;
  private profile: GaitProfile | null = null;
  private state: GaitState | null = null;
  private command: GaitCommand = { speed: 0, turnRate: 0 };
  private active = false;
  private raf = 0;
  private lastNow = 0;
  private pendingSeconds = 0;
  private frameCount = 0;
  private degradedFrames = 0;
  private errors = 0;
  private lastDegradedReason: string | null = null;
  private kneeBend: { left: number | null; right: number | null } = { left: null, right: null };
  private restBefore: string | null = null;
  private restAfter: string | null = null;
  private baselineRestored: boolean | null = null;
  private lastSupport: { left: boolean; right: boolean } | null = null;
  private stubActivity: LocomotionStubActivity = {};
  private ownership: LocomotionOwnership = resolveLocomotionOwnership({});
  private lastApplied: GaitPoseSnapshot | null = null;

  constructor(
    private readonly vrm: VRM,
    private readonly options: {
      readRest?: () => Record<string, unknown> | null;
      render?: GaitWorkbenchRenderBridge;
      manualStep?: boolean;
      stubActivity?: LocomotionStubActivity;
      /** 单渲染通道：advance 不额外 render；由外部 render 钩子调用 prepareSinglePassRender。 */
      singlePass?: boolean;
    } = {},
  ) {
    this.stubActivity = options.stubActivity ?? {};
    this.ownership = resolveLocomotionOwnership(this.stubActivity);
  }

  private restHash(): string | null {
    const rest = this.options.readRest?.();
    return rest && typeof rest.hash === 'string' ? rest.hash : null;
  }

  setStubActivity(activity: LocomotionStubActivity): LocomotionOwnership {
    this.stubActivity = activity && typeof activity === 'object' ? { ...activity } : {};
    this.ownership = resolveLocomotionOwnership(this.stubActivity);
    return this.ownership;
  }

  ownershipSnapshot(): LocomotionOwnership {
    return this.ownership;
  }

  start(command: GaitCommand = { speed: 0 }, profileOverrides: Partial<GaitProfile> = {}): boolean {
    if (this.active) this.restore();
    const captured = this.captured ?? captureGaitRig(this.vrm);
    if (!captured) return false;
    const profile = createGaitProfile(captured.rig, profileOverrides);
    const state = createGaitState(captured.rig);
    if (!profile || !state || !this.setCommand(command)) return false;
    this.captured = captured;
    this.profile = profile;
    this.state = state;
    this.restBefore = this.restHash();
    this.restAfter = null;
    this.baselineRestored = null;
    this.frameCount = 0; this.degradedFrames = 0; this.errors = 0; this.lastDegradedReason = null;
    this.kneeBend = { left: null, right: null };
    this.lastSupport = null;
    this.lastApplied = null;
    this.active = true;
    this.step(0);
    if (!this.options.manualStep && !this.options.singlePass &&
      typeof requestAnimationFrame === 'function') this.startLoop();
    return true;
  }

  private startLoop(): void {
    const bridge = this.options.render;
    if (bridge) {
      let lastElapsed = bridge.elapsed();
      const tick = () => {
        if (!this.active) return;
        const elapsed = bridge.elapsed();
        if (elapsed !== null && elapsed !== lastElapsed) {
          const dt = lastElapsed === null ? 0 : Math.min(0.1, Math.max(0, elapsed - lastElapsed));
          lastElapsed = elapsed;
          this.step(dt);
          bridge.update(0);
          bridge.render();
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
      return;
    }
    this.lastNow = performance.now();
    this.pendingSeconds = 0;
    const tick = (now: number) => {
      if (!this.active) return;
      const elapsed = Math.min(0.1, Math.max(0, (now - this.lastNow) / 1000));
      this.lastNow = now;
      this.pendingSeconds += elapsed;
      // 无渲染桥（测试/无 renderer）时按 ~30fps 推进，避免高频重复更新矩阵。
      if (this.pendingSeconds >= 1 / 30) {
        const dt = Math.min(0.1, this.pendingSeconds);
        this.pendingSeconds = 0;
        this.step(dt);
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  setCommand(command: GaitCommand): boolean {
    if (!command || !finite(command.speed) || command.speed < 0) return false;
    const turnRate = command.turnRate ?? 0;
    if (!finite(turnRate)) return false;
    this.command = { speed: command.speed, turnRate };
    return true;
  }

  /** 同步推进一步并写姿态；测试/手动步进可脱离 rAF 调用。 */
  step(dtSeconds: number): GaitWorkbenchSnapshot | null {
    const captured = this.captured, profile = this.profile, state = this.state;
    if (!captured || !profile || !state) return null;
    if (!finite(dtSeconds) || dtSeconds < 0 || dtSeconds > 0.25) return null;
    const next = stepGaitState(state, this.command, dtSeconds, captured.rig, profile);
    if (!next) return null;
    this.state = next.state;
    this.lastSupport = { left: next.pose.support.left.stance, right: next.pose.support.right.stance };
    const applied = applyGaitPose(captured, this.vrm.scene, next.pose, this.ownership);
    this.errors += applied.errors;
    this.degradedFrames += applied.degraded;
    if (applied.lastDegradedReason) this.lastDegradedReason = applied.lastDegradedReason;
    this.kneeBend = applied.kneeBend;
    this.lastApplied = snapshotOwnedPose(captured, this.ownership);
    this.frameCount += 1;
    return this.snapshot();
  }

  /** Task 3 手动步进：设命令、推进同 tick 的 dt；默认模式同步 raw 后额外重绘一次。 */
  advance(dtSeconds: number, command?: GaitCommand): GaitWorkbenchSnapshot | null {
    if (command && !this.setCommand(command)) return null;
    const snap = this.step(dtSeconds);
    if (snap && this.options.render && !this.options.singlePass) {
      this.options.render.update(0);
      this.options.render.render();
    }
    return snap;
  }

  /** Round 2 single-pass：产品已有 render 调用前恢复最近步态姿态并仅同步一次 raw。 */
  prepareSinglePassRender(): boolean {
    if (!this.active || !this.options.singlePass || !this.lastApplied) return false;
    restoreOwnedPose(this.lastApplied);
    this.vrm.scene.updateMatrixWorld(true);
    this.options.render?.update(0);
    return true;
  }

  restore(): boolean {
    this.active = false;
    if (typeof cancelAnimationFrame === 'function' && this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.pendingSeconds = 0;
    const captured = this.captured;
    this.lastApplied = null;
    if (!captured) return true;
    const maxDelta = resetOwnedBaseline(captured, this.ownership);
    this.vrm.scene.updateMatrixWorld(true);
    this.baselineRestored = maxDelta < 1e-9;
    this.restAfter = this.restHash();
    if (this.options.render) {
      this.options.render.update(0);
      this.options.render.render();
    }
    return this.baselineRestored;
  }

  dispose(): void { this.restore(); }

  snapshot(): GaitWorkbenchSnapshot {
    const hashNow = this.restHash();
    const owned = new Set(this.ownership.ownedBones);
    const touchedBones = this.captured
      ? (Object.keys(this.captured.nodes) as GaitWorkbenchNodeKey[]).filter((key) =>
        Boolean(this.captured!.nodes[key]) && owned.has(GAIT_WORKBENCH_NODE_NAMES[key])).length
      : 0;
    return {
      schema: GAIT_WORKBENCH_SCHEMA, active: this.active,
      applyMode: 'additive:false-baseline-reset', frameCount: this.frameCount,
      atSeconds: this.state?.atSeconds ?? null, phase: this.state?.phase ?? null,
      speed: this.state?.speed ?? null, yaw: this.state?.yaw ?? null,
      degradedFrames: this.degradedFrames, errors: this.errors,
      lastDegradedReason: this.lastDegradedReason, kneeBendDeg: { ...this.kneeBend },
      rest: {
        hashBefore: this.restBefore, hashNow, hashAfter: this.restAfter,
        beforeEqualsNow: this.restBefore !== null && hashNow !== null ? this.restBefore === hashNow : null,
        unchanged: this.restBefore !== null && this.restAfter !== null ? this.restBefore === this.restAfter : null,
      },
      baselineRestored: this.baselineRestored, touchedBones,
      support: this.lastSupport ? { ...this.lastSupport } : null,
      renderMode: this.options.singlePass ? 'single-pass' : 'default',
      compatibility: {
        upperBodyYielded: this.ownership.upperBodyYielded,
        activeStubs: [...this.ownership.activeStubs],
        ownedBones: [...this.ownership.ownedBones],
      },
    };
  }
}
