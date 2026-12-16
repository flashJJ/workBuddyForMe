import { describe, expect, it } from 'vitest';
import {
  canonicalToRigPoint, createGaitProfile, createGaitState, stepGaitState,
  type GaitCommand, type GaitPose, type GaitProfile, type GaitState,
} from '../gait-trajectory';
import { solveGaitLeg } from '../gait-leg-solver';

const RIG = {
  hipHeight: 0.785, upperLegLength: 0.4, lowerLegLength: 0.4,
  footHalfWidth: 0.09, footForwardOffset: 0, ankleHeight: 0,
};
const DT = 1 / 60;

function profileOf(overrides: Partial<GaitProfile> = {}): GaitProfile {
  const profile = createGaitProfile(RIG, overrides);
  expect(profile).not.toBeNull();
  return profile!;
}

function runFrames(
  start: GaitState,
  command: GaitCommand,
  frames: number,
  profile: GaitProfile,
): { state: GaitState; poses: GaitPose[] } {
  let state = start;
  const poses: GaitPose[] = [];
  for (let i = 0; i < frames; i += 1) {
    const next = stepGaitState(state, command, DT, RIG, profile);
    expect(next).not.toBeNull();
    state = next!.state;
    poses.push(next!.pose);
  }
  return { state, poses };
}

function worldFoot(pose: GaitPose, side: 'left' | 'right'): { x: number; z: number } {
  const target = pose.feet[side].target;
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  return { x: pose.root.x + target.x * c + target.z * s, z: pose.root.z - target.x * s + target.z * c };
}

function expectReachable(pose: GaitPose): void {
  for (const side of ['left', 'right'] as const) {
    const target = pose.feet[side].target;
    const hip = pose.hip;
    const solution = solveGaitLeg({
      hip, target, pole: { x: hip.x, y: hip.y, z: hip.z + 1 },
      upperLength: RIG.upperLegLength, lowerLength: RIG.lowerLegLength,
    });
    expect(solution.ok).toBe(true);
    expect(solution.degraded).toBe(false);
    expect(Number.isFinite(solution.kneeBendDeg)).toBe(true);
    expect(solution.interiorKneeDeg).toBeGreaterThan(30);
    expect(solution.interiorKneeDeg).toBeLessThan(179);
    for (const value of Object.values(target)) expect(Number.isFinite(value)).toBe(true);
  }
}

describe('v7.8 Task 2 程序化步态目标（TR-2.1）', () => {
  const profile = profileOf();

  it('静止输入保持双支撑站立，无抬脚/摇摆', () => {
    const state = createGaitState(RIG)!;
    const { poses } = runFrames(state, { speed: 0 }, 60, profile);
    for (const pose of poses) {
      expect(pose.speed).toBe(0);
      expect(pose.phase).toBe(0);
      expect(pose.support.left.stance).toBe(true);
      expect(pose.support.right.stance).toBe(true);
      expect(pose.hip.x).toBeCloseTo(0, 12);
      expect(pose.hip.y).toBeCloseTo(RIG.hipHeight, 12);
      expect(pose.feet.left.target.y).toBe(RIG.ankleHeight);
      expect(pose.feet.right.target.y).toBe(RIG.ankleHeight);
      expect(pose.armSwing.left).toBeCloseTo(0, 12);
      expect(pose.armSwing.right).toBeCloseTo(0, 12);
      expect(pose.pelvisYawRad).toBeCloseTo(0, 12);
      expect(pose.chestYawRad).toBeCloseTo(0, 12);
      expect(pose.feet.left.pitchRad).toBe(0);
      expect(pose.feet.right.pitchRad).toBe(0);
      expectReachable(pose);
    }
  });

  it('常速步行：支撑脚世界锁定、摆动脚抬脚、左右交替、摆臂反向且全程可达', () => {
    const state = createGaitState(RIG)!;
    const { state: end, poses } = runFrames(state, { speed: 0.35 }, 240, profile);
    expect(end.root.z).toBeGreaterThan(0.5);
    let lockPairs = 0;
    let swingSamples = 0;
    let maxLift = 0;
    for (let i = 0; i < poses.length; i += 1) {
      const pose = poses[i]!;
      expectReachable(pose);
      expect(pose.armSwing.left).toBeCloseTo(-pose.armSwing.right, 12);
      for (const side of ['left', 'right'] as const) {
        const foot = pose.feet[side];
        maxLift = Math.max(maxLift, foot.target.y - RIG.ankleHeight);
        if (foot.stance) expect(foot.target.y).toBe(RIG.ankleHeight);
        else swingSamples += 1;
        if (i > 0 && poses[i - 1]!.feet[side].stance && foot.stance) {
          const before = worldFoot(poses[i - 1]!, side);
          const after = worldFoot(pose, side);
          expect(after.x).toBeCloseTo(before.x, 9);
          expect(after.z).toBeCloseTo(before.z, 9);
          lockPairs += 1;
        }
      }
    }
    expect(lockPairs).toBeGreaterThan(80);
    expect(swingSamples).toBeGreaterThan(40);
    expect(maxLift).toBeGreaterThan(profile.swingHeight * 0.9);
    expect(maxLift).toBeLessThanOrEqual(profile.swingHeight + 1e-9);
  });

  it('加速输入速度受加速度限制，全程可达且无 NaN', () => {
    const state = createGaitState(RIG)!;
    const { poses } = runFrames(state, { speed: 0.45 }, 120, profile);
    let previousSpeed = 0;
    for (const pose of poses) {
      expect(pose.speed).toBeGreaterThanOrEqual(previousSpeed - 1e-12);
      expect(pose.speed - previousSpeed).toBeLessThanOrEqual(profile.acceleration * DT + 1e-9);
      expect(Number.isFinite(pose.hip.y)).toBe(true);
      expectReachable(pose);
      previousSpeed = pose.speed;
    }
    expect(previousSpeed).toBeCloseTo(0.45, 3);
  });

  it('停止指令后 300ms 内收步：根不再位移、双脚回到地面且无摆动残留', () => {
    const state = createGaitState(RIG)!;
    let current = state;
    // 先稳定步行，再等到刚进入摆动相时给停止指令
    let stoppedFrom: GaitState | null = null;
    for (let i = 0; i < 600 && !stoppedFrom; i += 1) {
      const next = stepGaitState(current, { speed: 0.45 }, DT, RIG, profile)!;
      current = next.state;
      const swingLocal = Math.min(
        next.pose.feet.left.stance ? 2 : next.pose.feet.left.localPhase - profile.stanceDuty,
        next.pose.feet.right.stance ? 2 : next.pose.feet.right.localPhase - profile.stanceDuty,
      );
      if (i > 120 && swingLocal >= 0 && swingLocal < 0.03) stoppedFrom = current;
    }
    expect(stoppedFrom).not.toBeNull();
    const stop = runFrames(stoppedFrom!, { speed: 0 }, 18, profile);
    for (const pose of stop.poses) expectReachable(pose);
    const settled = stop.state;
    expect(settled.speed).toBe(0);
    expect(settled.feet.left.swingTo).toBeNull();
    expect(settled.feet.right.swingTo).toBeNull();
    const settledPose = stop.poses.at(-1)!;
    expect(settledPose.support.left.stance && settledPose.support.right.stance).toBe(true);
    expect(settledPose.feet.left.target.y).toBe(RIG.ankleHeight);
    expect(settledPose.feet.right.target.y).toBe(RIG.ankleHeight);
    const after = runFrames(settled, { speed: 0 }, 20, profile);
    expect(after.state.phase).toBe(settled.phase);
    expect(after.state.root).toEqual(settled.root);
  });

  it('自然度细节：摆动脚踝俯仰、支撑脚跟放平、骨盆与胸部反向扭转', () => {
    const { poses } = runFrames(createGaitState(RIG)!, { speed: 0.35 }, 120, profile);
    let minPitch = Infinity, maxPitch = -Infinity, maxPelvis = 0, maxChest = 0;
    for (const pose of poses) {
      for (const side of ['left', 'right'] as const) {
        const foot = pose.feet[side];
        minPitch = Math.min(minPitch, foot.pitchRad);
        maxPitch = Math.max(maxPitch, foot.pitchRad);
        if (foot.stance && foot.localPhase > profile.heelSettlePhase + 1e-9) {
          expect(foot.pitchRad).toBe(0);
        }
      }
      expect(pose.pelvisYawRad).toBeCloseTo(
        -pose.chestYawRad * (profile.pelvisYawRad / profile.chestYawRad), 10,
      );
      maxPelvis = Math.max(maxPelvis, Math.abs(pose.pelvisYawRad));
      maxChest = Math.max(maxChest, Math.abs(pose.chestYawRad));
    }
    expect(minPitch).toBeLessThan(-profile.toeOffRad * 0.8);
    expect(maxPitch).toBeGreaterThan(profile.heelStrikeRad * 0.8);
    expect(maxPelvis).toBeGreaterThan(profile.pelvisYawRad * 0.9);
    expect(maxChest).toBeGreaterThan(profile.chestYawRad * 0.9);
  });

  it('原地转向输入：yaw 推进、双脚交替摆动、目标仍可达', () => {
    const state = createGaitState(RIG)!;
    const { state: end, poses } = runFrames(state, { speed: 0, turnRate: 1.2 }, 120, profile);
    expect(end.yaw).toBeGreaterThan(1.5);
    let leftSwung = false, rightSwung = false;
    for (const pose of poses) {
      expectReachable(pose);
      expect(Number.isFinite(pose.phase)).toBe(true);
      if (pose.support.left.swing) leftSwung = true;
      if (pose.support.right.swing) rightSwung = true;
    }
    expect(leftSwung && rightSwung).toBe(true);
  });
});

describe('v7.8 Task 2 求解器与 rig 符号（TR-2.1/2.2）', () => {
  it('超远目标收缩到有限膝弯并标记 degraded，过近/退化/非法输入不产生 NaN', () => {
    const far = solveGaitLeg({
      hip: { x: 0, y: 0.785, z: 0 }, target: { x: 0, y: 0.1, z: 1.5 },
      pole: { x: 0, y: 0.785, z: 1 }, upperLength: 0.4, lowerLength: 0.4,
    });
    expect(far.ok).toBe(true);
    expect(far.reachable).toBe(false);
    expect(far.degraded).toBe(true);
    expect(far.softened).toBe(true);
    expect(far.reason).toBe('unreachable');
    expect(far.clampedDistance).toBeCloseTo(far.maxReach, 9);
    expect(far.kneeBendDeg).toBeGreaterThanOrEqual(4.9);
    expect(far.kneeBendDeg).toBeLessThan(10);
    expect(Math.hypot(far.end.x - far.target.x, far.end.y - far.target.y, far.end.z - far.target.z)).toBeLessThan(1e-9);

    const near = solveGaitLeg({
      hip: { x: 0, y: 0.5, z: 0 }, target: { x: 0.02, y: 0.5, z: 0.02 },
      pole: { x: 0, y: 0.5, z: 1 }, upperLength: 0.4, lowerLength: 0.4,
    });
    expect(near.degraded).toBe(true);
    expect(near.reason).toBe('too-close');
    expect(near.kneeBendDeg).toBeLessThanOrEqual(150.1);
    expect(Number.isFinite(near.interiorKneeDeg)).toBe(true);

    const degenerate = solveGaitLeg({
      hip: { x: 0, y: 0.5, z: 0 }, target: { x: 0, y: 0.5, z: 0 },
      pole: { x: 0, y: 0.5, z: 1 }, upperLength: 0.4, lowerLength: 0.4,
    });
    expect(degenerate.degraded).toBe(true);
    expect(degenerate.reason).toBe('degenerate-direction');
    expect(Object.values(degenerate.end).every(Number.isFinite)).toBe(true);

    const bad = solveGaitLeg({
      hip: { x: 0, y: Number.NaN, z: 0 }, target: { x: 0, y: 0, z: 0 },
      upperLength: 0.4, lowerLength: 0.4,
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe('invalid-input');
  });

  it('VRM0/VRM1 轴向符号映射与膝弯方向确定，左右脚不交换', () => {
    const signsList = [
      { name: 'vrm1', signs: { leftSign: 1 as const, forwardSign: 1 as const } },
      { name: 'vrm0', signs: { leftSign: -1 as const, forwardSign: -1 as const } },
    ];
    for (const { signs } of signsList) {
      const left = canonicalToRigPoint({ x: 0.09, y: 0, z: 0.12 }, signs);
      const right = canonicalToRigPoint({ x: -0.09, y: 0, z: 0.12 }, signs);
      expect(left.x).toBe(signs.leftSign * 0.09);
      expect(right.x).toBe(-signs.leftSign * 0.09);
      expect(left.z).toBe(signs.forwardSign * 0.12);
      expect(left.x).not.toBe(right.x);
      const hip = canonicalToRigPoint({ x: 0, y: 0.785, z: 0 }, signs);
      const pole = canonicalToRigPoint({ x: 0, y: 0.785, z: 1 }, signs);
      const target = canonicalToRigPoint({ x: 0.09, y: 0, z: 0.12 }, signs);
      const solution = solveGaitLeg({
        hip, target, pole, upperLength: 0.4, lowerLength: 0.4,
      });
      expect(solution.ok).toBe(true);
      expect(solution.degraded).toBe(false);
      const mid = {
        x: (hip.x + target.x) / 2, y: (hip.y + target.y) / 2, z: (hip.z + target.z) / 2,
      };
      const forward = (solution.joint.x - mid.x) * 0 + (solution.joint.z - mid.z) * signs.forwardSign;
      expect(forward).toBeGreaterThan(0);
      expect(solution.interiorKneeDeg).toBeGreaterThan(5);
      expect(solution.interiorKneeDeg).toBeLessThan(179);
    }
  });

  it('相同输入序列结果完全确定；反向 yaw 移动方向相反且目标可达', () => {
    const profile = profileOf({ swingHeight: 0.05 });
    const first = runFrames(createGaitState(RIG)!, { speed: 0.3, turnRate: 0 }, 180, profile);
    const second = runFrames(createGaitState(RIG)!, { speed: 0.3, turnRate: 0 }, 180, profile);
    expect(first.state).toEqual(second.state);
    expect(first.poses).toEqual(second.poses);
    const reversedState = { ...createGaitState(RIG)!, yaw: Math.PI };
    const reversed = runFrames(reversedState, { speed: 0.3, turnRate: 0 }, 180, profile);
    expect(reversed.state.root.z).toBeLessThan(-0.5);
    for (const pose of reversed.poses) expectReachable(pose);
  });
});
