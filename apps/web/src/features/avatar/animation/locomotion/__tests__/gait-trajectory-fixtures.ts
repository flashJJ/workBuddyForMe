/** 步态轨迹测试夹具（批次 22 从 gait-trajectory.test.ts 外提，守 260 行预警） */
import { expect } from 'vitest';
import {
  createGaitProfile,
  stepGaitState,
  type GaitCommand,
  type GaitPose,
  type GaitProfile,
  type GaitState,
} from '../gait-trajectory';
import { solveGaitLeg } from '../gait-leg-solver';

export const RIG = {
  hipHeight: 0.785, upperLegLength: 0.4, lowerLegLength: 0.4,
  footHalfWidth: 0.09, footForwardOffset: 0, ankleHeight: 0,
};
export const DT = 1 / 60;

export function profileOf(overrides: Partial<GaitProfile> = {}): GaitProfile {
  const profile = createGaitProfile(RIG, overrides);
  expect(profile).not.toBeNull();
  return profile!;
}

export function runFrames(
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

export function worldFoot(pose: GaitPose, side: 'left' | 'right'): { x: number; z: number } {
  const target = pose.feet[side].target;
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  return { x: pose.root.x + target.x * c + target.z * s, z: pose.root.z - target.x * s + target.z * c };
}

export function expectReachable(pose: GaitPose): void {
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
