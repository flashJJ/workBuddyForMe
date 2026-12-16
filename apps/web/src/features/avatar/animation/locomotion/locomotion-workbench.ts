/**
 * v7.8 Task 2：隔离步态工装（仅 dev/CDP）。additive:false 独立姿态：
 * 每帧先把 touched 骨恢复为捕获基线，再写绝对目标；不修改 Skeleton REST、
 * VrmController 循环、mask、坐姿/持物或 scene 变换。渲染桥只在工装激活期
 * 把 normalized 姿态同步到 raw 并重绘一次，不替换产品 update/render。
 */
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { applyTwoBoneIk } from '../adapters/vrm-ik';
import { solveGaitLeg } from './gait-leg-solver';
import {
  captureGaitRig, vecOf, type CapturedGaitRig, type GaitWorkbenchSide,
} from './locomotion-workbench-capture';
import {
  createGaitProfile, createGaitState, stepGaitState,
  type GaitCommand, type GaitPose, type GaitProfile, type GaitState,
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

  constructor(
    private readonly vrm: VRM,
    private readonly options: {
      readRest?: () => Record<string, unknown> | null;
      render?: GaitWorkbenchRenderBridge;
    } = {},
  ) {}

  private restHash(): string | null {
    const rest = this.options.readRest?.();
    return rest && typeof rest.hash === 'string' ? rest.hash : null;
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
    this.active = true;
    this.step(0);
    if (typeof requestAnimationFrame === 'function') this.startLoop();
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

  /** 同步推进一步并写姿态；测试可脱离 rAF 调用。 */
  step(dtSeconds: number): GaitWorkbenchSnapshot | null {
    const captured = this.captured, profile = this.profile, state = this.state;
    if (!captured || !profile || !state) return null;
    if (!finite(dtSeconds) || dtSeconds < 0 || dtSeconds > 0.25) return null;
    const next = stepGaitState(state, this.command, dtSeconds, captured.rig, profile);
    if (!next) return null;
    this.state = next.state;
    this.lastSupport = { left: next.pose.support.left.stance, right: next.pose.support.right.stance };
    this.applyPose(captured, next.pose);
    return this.snapshot();
  }

  restore(): boolean {
    this.active = false;
    if (typeof cancelAnimationFrame === 'function' && this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.pendingSeconds = 0;
    const captured = this.captured;
    if (!captured) return true;
    let maxDelta = 0;
    for (const [node, base] of captured.baselineLocal) {
      node.position.copy(base.position);
      node.quaternion.copy(base.quaternion);
      maxDelta = Math.max(maxDelta, node.position.distanceTo(base.position),
        1 - Math.abs(node.quaternion.dot(base.quaternion)));
    }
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
      baselineRestored: this.baselineRestored, touchedBones: this.captured?.touched.length ?? 0,
      support: this.lastSupport ? { ...this.lastSupport } : null,
    };
  }

  private applyWorldDelta(node: THREE.Object3D, baseLocalQ: THREE.Quaternion, deltaWorld: THREE.Quaternion): void {
    const parentQ = node.parent ? node.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    const localDelta = parentQ.clone().invert().multiply(deltaWorld).multiply(parentQ);
    node.quaternion.copy(localDelta.multiply(baseLocalQ));
  }

  private applyPose(c: CapturedGaitRig, pose: GaitPose): void {
    for (const [node, base] of c.baselineLocal) {
      node.position.copy(base.position);
      node.quaternion.copy(base.quaternion);
    }
    const delta = new THREE.Vector3(
      c.leftAxis.x * pose.hip.x + c.forwardAxis.x * pose.hip.z,
      pose.hip.y - c.standingHipHeight,
      c.leftAxis.z * pose.hip.x + c.forwardAxis.z * pose.hip.z,
    );
    const hips = c.nodes.hips!;
    if (hips.parent) {
      hips.parent.updateWorldMatrix(true, false);
      hips.position.copy(hips.parent.worldToLocal(c.hipsBaseWorld.clone().add(delta)));
    }
    this.vrm.scene.updateMatrixWorld(true);
    const up = new THREE.Vector3(0, 1, 0);
    const baseOf = (node: THREE.Object3D) => c.baselineLocal.get(node)!.quaternion;
    if (pose.pelvisYawRad !== 0) {
      this.applyWorldDelta(hips, baseOf(hips), new THREE.Quaternion().setFromAxisAngle(up, pose.pelvisYawRad));
      this.vrm.scene.updateMatrixWorld(true);
    }
    const spine = c.nodes.spine;
    if (spine && pose.chestYawRad !== pose.pelvisYawRad) {
      // 脊柱相对骨盆反向扭转，使胸/肩总世界 yaw 达到 pose.chestYawRad。
      this.applyWorldDelta(spine, baseOf(spine),
        new THREE.Quaternion().setFromAxisAngle(up, pose.chestYawRad - pose.pelvisYawRad));
      this.vrm.scene.updateMatrixWorld(true);
    }
    for (const side of ['left', 'right'] as GaitWorkbenchSide[]) {
      const arm = c.nodes[`${side}UpperArm`]!;
      const swingQ = new THREE.Quaternion().setFromAxisAngle(c.leftAxis, -pose.armSwing[side]);
      this.applyWorldDelta(arm, baseOf(arm), swingQ);
      const forearm = c.nodes[`${side}LowerArm`];
      if (forearm) {
        const forward = Math.max(0, Math.min(1, pose.armSwing[side] / 0.48));
        if (forward > 1e-4) {
          // 摆臂向前时肘部额外弯曲；随上臂/躯干继承，不独立改世界朝向。
          this.applyWorldDelta(forearm, baseOf(forearm),
            new THREE.Quaternion().setFromAxisAngle(c.leftAxis, -0.3 * forward));
        }
      }
      const target = pose.feet[side].target;
      const targetWorld = new THREE.Vector3(
        c.origin.x + c.leftAxis.x * target.x + c.forwardAxis.x * target.z,
        c.origin.y + target.y,
        c.origin.z + c.leftAxis.z * target.x + c.forwardAxis.z * target.z,
      );
      const upper = c.nodes[`${side}UpperLeg`]!;
      const lower = c.nodes[`${side}LowerLeg`]!;
      const foot = c.nodes[`${side}Foot`]!;
      const hipWorld = upper.getWorldPosition(new THREE.Vector3());
      const kneeWorld = lower.getWorldPosition(new THREE.Vector3());
      const poleWorld = kneeWorld.clone().addScaledVector(c.forwardAxis, 0.25);
      const lengths = c.sideLengths[side];
      const solved = solveGaitLeg({
        hip: vecOf(hipWorld), target: vecOf(targetWorld), pole: vecOf(poleWorld),
        upperLength: lengths.upper, lowerLength: lengths.lower, minBendDeg: 5, maxFlexDeg: 150,
      });
      if (!solved.ok) { this.errors += 1; continue; }
      if (solved.degraded) { this.degradedFrames += 1; this.lastDegradedReason = solved.reason; }
      this.kneeBend[side] = solved.kneeBendDeg;
      if (!applyTwoBoneIk(c.boneRefs, {
        upper: `${side}UpperLeg`, lower: `${side}LowerLeg`, end: `${side}Foot`,
        target: solved.target, pole: vecOf(poleWorld), weight: 1, relax: 0,
      })) {
        this.errors += 1;
      }
      const pitchQ = new THREE.Quaternion().setFromAxisAngle(c.leftAxis, -pose.feet[side].pitchRad);
      const footWorldQ = pitchQ.multiply(c.baselineFootWorldQuat[side].clone());
      const footParentQ = foot.parent ? foot.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      foot.quaternion.copy(footParentQ.invert().multiply(footWorldQ));
    }
    this.vrm.scene.updateMatrixWorld(true);
    this.frameCount += 1;
  }
}
