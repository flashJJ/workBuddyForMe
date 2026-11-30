import { describe, expect, it } from 'vitest';
import {
  CAMERA_RIG_DURATION_MS,
  CAMERA_RIG_VIEWS,
  cameraRigFor,
  lerpCameraRig,
} from './camera-rig';
import { CAMERA_PRESETS } from '../../cues';

describe('v6.2 M0：真实运镜契约', () => {
  it('五档 preset 全覆盖，参数在合理区间', () => {
    for (const preset of CAMERA_PRESETS) {
      const rig = cameraRigFor(preset);
      expect(rig.distance).toBeGreaterThan(0.5);
      expect(rig.distance).toBeLessThanOrEqual(1);
      expect(rig.fov).toBeGreaterThanOrEqual(25);
      expect(rig.fov).toBeLessThanOrEqual(45);
      expect(rig.lookLift).toBeGreaterThanOrEqual(0);
      expect(rig.lookLift).toBeLessThanOrEqual(0.3);
      expect(Math.abs(rig.lateral)).toBeLessThanOrEqual(0.2);
    }
    expect(CAMERA_RIG_DURATION_MS).toBeGreaterThan(0);
  });

  it('wide 最远、close 最近；特写 FOV 小于全景', () => {
    expect(CAMERA_RIG_VIEWS.wide.distance).toBeGreaterThan(CAMERA_RIG_VIEWS.medium.distance);
    expect(CAMERA_RIG_VIEWS.medium.distance).toBeGreaterThan(CAMERA_RIG_VIEWS.close.distance);
    expect(CAMERA_RIG_VIEWS.close.fov).toBeLessThan(CAMERA_RIG_VIEWS.wide.fov);
    expect(CAMERA_RIG_VIEWS['over-shoulder'].lateral).toBeGreaterThan(0);
  });

  it('插值端点等于目标值，进度被夹紧', () => {
    const from = CAMERA_RIG_VIEWS.wide;
    const to = CAMERA_RIG_VIEWS.close;
    expect(lerpCameraRig(from, to, 0)).toEqual(from);
    expect(lerpCameraRig(from, to, 1)).toEqual(to);
    expect(lerpCameraRig(from, to, 2)).toEqual(to);
    expect(lerpCameraRig(from, to, -1)).toEqual(from);
    const mid = lerpCameraRig(from, to, 0.5);
    expect(mid.distance).toBeCloseTo((from.distance + to.distance) / 2, 5);
  });
});
