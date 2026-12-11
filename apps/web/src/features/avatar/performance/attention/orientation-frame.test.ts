import { describe, expect, it } from 'vitest';
import { orientationFrameSchema } from '@wbfm/shared/schemas';
import { createOrientationFrame } from './orientation-frame';

const base = {
  frameId: 1, baseSceneRotationY: Math.PI, turnYaw: 0.2,
  sceneFacingCurrent: 0.1, sceneFacingLock: 0,
  swayYaw: 0.01, rootYaw: 0.03, attentionYaw: 1.2, movementYaw: 0,
};

describe('createOrientationFrame', () => {
  it('VRM0 π 基准下合成 delta/effectiveBodyYaw，且 prop 按拓扑区分', () => {
    const frame = createOrientationFrame(base);
    expect(frame.delta).toBeCloseTo(0.34, 10);
    expect(frame.effectiveBodyYaw).toBeCloseTo(Math.PI + 0.34, 10);
    expect(frame.propYaw).toEqual({ sceneFixed: 0.1, bodyFollowing: null, hand: 'bone-world' });
    expect(orientationFrameSchema.parse(frame)).toEqual(frame);
  });

  it('VRM1 0 基准与场景锁使用同一公式', () => {
    const frame = createOrientationFrame({
      ...base, baseSceneRotationY: 0, turnYaw: 2, sceneFacingCurrent: 0.2, sceneFacingLock: 0.5,
    });
    expect(frame.delta).toBeCloseTo(1 + 0.04 + 0.2, 10);
    expect(frame.effectiveBodyYaw).toBeCloseTo(frame.delta, 10);
    expect(frame.sceneFacingLock).toBe(0.5);
  });

  it('父节点 yaw、attention、movement 与身体朝向独立记录', () => {
    const frame = createOrientationFrame({
      ...base, parentWorldYaw: -0.4, attentionYaw: 2.4, movementYaw: -1.1,
      bodyFollowingPropYaw: 0.34,
    });
    expect(frame.parentWorldYaw).toBe(-0.4);
    expect(frame.attentionYaw).toBe(2.4);
    expect(frame.movementYaw).toBe(-1.1);
    expect(frame.propYaw.bodyFollowing).toBeCloseTo(frame.delta, 10);
    expect(frame.propYaw.sceneFixed).toBe(frame.sceneFacingCurrent);
  });

  it('NaN/非法 lock 被确定性兜底，不污染 frame', () => {
    const frame = createOrientationFrame({
      ...base, turnYaw: Number.NaN, swayYaw: Number.POSITIVE_INFINITY,
      sceneFacingLock: 3, movementYaw: Number.NaN,
    });
    expect(frame.delta).toBeCloseTo(0.13, 10);
    expect(frame.sceneFacingLock).toBe(1);
    expect(Number.isFinite(frame.effectiveBodyYaw)).toBe(true);
    expect(orientationFrameSchema.safeParse(frame).success).toBe(true);
  });
});
