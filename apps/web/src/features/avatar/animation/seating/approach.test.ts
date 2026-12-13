import { describe, expect, it } from 'vitest';
import { planSeatApproach } from './approach';

const base = { stage: { x: 0, z: 0 }, scale: 1 };

/** 用计划目标反推：演员移动后座面应落到演员原点 */
function residualSeat(
  seat: { x: number; z: number },
  yaw: number,
  scale: number,
  plan: { target: { x: number; z: number } },
): { x: number; z: number } {
  // 世界座面 = R(yaw)·local·scale；舞台 z 只有 0.4 倍进入世界
  const worldX = scale * (Math.cos(yaw) * seat.x + Math.sin(yaw) * seat.z);
  const worldZ = scale * (-Math.sin(yaw) * seat.x + Math.cos(yaw) * seat.z);
  const movedX = plan.target.x - base.stage.x;
  const movedZ = (plan.target.z - base.stage.z) * 0.4;
  const leftX = worldX - movedX;
  const leftZ = worldZ - movedZ;
  return {
    x: Math.cos(yaw) * leftX - Math.sin(yaw) * leftZ,
    z: Math.sin(yaw) * leftX + Math.cos(yaw) * leftZ,
  };
}

describe('seat approach plan', () => {
  it('walks straight toward a seat on the actor right at yaw 0', () => {
    const plan = planSeatApproach({ ...base, seat: { x: 0.5, z: 0 }, yaw: 0 });
    expect(plan.target.x).toBeCloseTo(0.5, 6);
    expect(plan.target.z).toBeCloseTo(0, 6);
    expect(plan.distanceM).toBeCloseTo(0.5, 6);
    expect(plan.durationMs).toBeGreaterThanOrEqual(240);
  });

  it('uses the 0.4 stage z ratio and keeps world distance for duration', () => {
    const plan = planSeatApproach({ ...base, seat: { x: 0, z: -0.5 }, yaw: Math.PI });
    expect(plan.target.z).toBeCloseTo(1.25, 6);
    expect(plan.target.x).toBeCloseTo(0, 6);
    expect(plan.distanceM).toBeCloseTo(0.5, 6);
  });

  it('rotates the local seat offset into world before walking', () => {
    const plan = planSeatApproach({ ...base, seat: { x: 0.5, z: 0 }, yaw: Math.PI / 2 });
    expect(plan.target.x).toBeCloseTo(0, 6);
    expect(plan.target.z).toBeCloseTo(-1.25, 6);
  });

  it('scales the world delta with the avatar fit scale', () => {
    const plan = planSeatApproach({ ...base, seat: { x: 0.25, z: 0 }, yaw: 0, scale: 2 });
    expect(plan.target.x).toBeCloseTo(0.5, 6);
    expect(plan.distanceM).toBeCloseTo(0.5, 6);
  });

  it('lands the seat back on the actor across yaw/scale combinations', () => {
    for (const yaw of [0, Math.PI / 3, Math.PI, -2.1]) {
      for (const scale of [0.7, 1, 1.6]) {
        const seat = { x: 0.23, z: -0.41 };
        const plan = planSeatApproach({ ...base, seat, yaw, scale });
        const residual = residualSeat(seat, yaw, scale, plan);
        expect(residual.x).toBeCloseTo(0, 6);
        expect(residual.z).toBeCloseTo(0, 6);
      }
    }
  });

  it('clamps duration for long and short walks', () => {
    const far = planSeatApproach({ ...base, seat: { x: 9, z: 0 }, yaw: 0 });
    const near = planSeatApproach({ ...base, seat: { x: 0.01, z: 0 }, yaw: 0 });
    expect(far.durationMs).toBe(1800);
    expect(near.durationMs).toBe(240);
  });
});
