import { describe, expect, it } from 'vitest';
import { createGaitProfile, createGaitState, stepGaitState } from '../gait-trajectory';
import {
  computeRoamingArmBias, ROAMING_ARM_SWING_SCALE,
  ROAMING_SWING_LIFT_SCALE, ROAMING_SWING_LIFT_PEAK_DELAY, shapeRoamingGaitPose,
} from './roaming-gait-shape';

const rig = {
  hipHeight: 0.5308, upperLegLength: 0.2573, lowerLegLength: 0.2816,
  footHalfWidth: 0.0476, footForwardOffset: -0.0194, ankleHeight: 0,
};

function sampleCycle(speed = 0.23) {
  const profile = createGaitProfile(rig)!;
  let state = createGaitState(rig)!;
  const frames: Array<{ pose: NonNullable<ReturnType<typeof stepGaitState>>['pose']; state: typeof state }> = [];
  for (let i = 0; i < 60 * 4; i += 1) {
    const next = stepGaitState(state, { speed }, 1 / 60, rig, profile);
    if (!next) throw new Error('stepGaitState failed');
    state = next.state;
    if (i >= 60 * 3) frames.push({ pose: next.pose, state: next.state });
  }
  return { profile, frames };
}

describe('产品漫游步态外形修正（roaming-gait-shape）', () => {
  it('垂臂基线决定摆臂中心偏置：手线越前倾偏置越大', () => {
    const forward = { x: 0, y: 0, z: 1 };
    const straight = { shoulder: { x: 0.2, y: 0.5, z: 0 }, hand: { x: 0.2, y: 0.1, z: 0 } };
    const base = computeRoamingArmBias(forward, { left: straight, right: straight }, 0.48);
    expect(base.left).toBeCloseTo(0.2381 * 0.48 * ROAMING_ARM_SWING_SCALE, 4);
    expect(base.left).toBe(base.right);
    const tilted = { shoulder: { x: 0.2, y: 0.5, z: 0 }, hand: { x: 0.2, y: 0.1, z: 0.06 } };
    const biased = computeRoamingArmBias(forward, { left: tilted, right: null }, 0.48);
    expect(biased.left).toBeCloseTo(
      0.7619 * Math.atan2(0.06, 0.4) + 0.2381 * 0.48 * ROAMING_ARM_SWING_SCALE, 4,
    );
    expect(biased.right).toBeCloseTo(base.right, 6);
  });

  it('摆臂缩放并扣中心偏置；静止活动度归零时回基线不偏移', () => {
    const { profile, frames } = sampleCycle();
    const frame = frames.find((f) => !f.pose.feet.left.stance)!;
    const bias = { left: 0.1, right: 0.1 };
    const shaped = shapeRoamingGaitPose({ ...frame, rig, profile, armBias: bias });
    expect(shaped.armSwing.left).toBeCloseTo(
      frame.pose.armSwing.left * ROAMING_ARM_SWING_SCALE - 0.1, 6,
    );
    const idle = shapeRoamingGaitPose({
      ...frame, rig, profile, armBias: bias,
      pose: { ...frame.pose, speed: 0, turnRate: 0, armSwing: { left: 0, right: 0 } },
    });
    expect(idle.armSwing).toEqual({ left: 0, right: 0 });
  });

  it('摆动脚延后抬升峰值并放大抬腿、延迟前送；支撑脚保持原目标', () => {
    const { profile, frames } = sampleCycle();
    const bias = { left: 0, right: 0 };
    const stanceFrame = frames.find((f) => f.pose.feet.left.stance)!;
    expect(shapeRoamingGaitPose({ ...stanceFrame, rig, profile, armBias: bias }).feet.left)
      .toEqual(stanceFrame.pose.feet.left);
    const duty = profile.stanceDuty;
    const swing = frames.find((f) => {
      if (f.pose.feet.left.stance) return false;
      const u = (((f.state.phase % 1) + 1) % 1 - duty) / (1 - duty);
      return u >= 0.7 && u <= 0.8;
    });
    expect(swing).toBeDefined();
    const shaped = shapeRoamingGaitPose({ ...swing!, rig, profile, armBias: bias });
    const before = swing!.pose.feet.left.target;
    const after = shaped.feet.left.target;
    expect(after.y).toBeGreaterThan(before.y);
    expect(after.z).toBeLessThan(before.z);
    expect(after.y).toBeLessThanOrEqual(profile.swingHeight * ROAMING_SWING_LIFT_SCALE + 1e-6);
    expect(ROAMING_SWING_LIFT_PEAK_DELAY).toBeGreaterThan(1);
  });
});
