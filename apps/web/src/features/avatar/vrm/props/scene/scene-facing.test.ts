import { describe, expect, it } from 'vitest';
import { SceneFacing, SCENE_BOUND_FACING_LIMIT } from './scene-facing';

function settle(facing: SceneFacing, behaviorId: string | null, turnYaw: number): number {
  let yaw = 0;
  for (let i = 0; i < 180; i += 1) yaw = facing.apply(behaviorId, 0, turnYaw, 0, 1 / 30);
  return yaw;
}

describe('SceneFacing v6.18', () => {
  it('无绑定场景时允许完整转身', () => {
    const facing = new SceneFacing();
    facing.setFacing(Math.PI);
    expect(settle(facing, null, 0)).toBeCloseTo(Math.PI, 2);
  });

  it('伏案等绑定场景期间只允许小幅侧身', () => {
    const facing = new SceneFacing();
    facing.setFacing(Math.PI);
    const yaw = settle(facing, 'behavior.work-focus', 0);
    expect(yaw).toBeCloseTo(SCENE_BOUND_FACING_LIMIT, 2);
    expect(Math.abs(yaw)).toBeLessThanOrEqual(SCENE_BOUND_FACING_LIMIT + 0.01);
  });

  it('伏案期间背对请求不生效，场景结束后恢复', () => {
    const facing = new SceneFacing();
    expect(Math.abs(settle(facing, 'behavior.work-focus', Math.PI))).toBeLessThanOrEqual(0.01);
    expect(Math.abs(settle(facing, null, Math.PI) - Math.PI)).toBeLessThanOrEqual(0.02);
  });

  it('手臂意图增量 = 身体实际转向增量，背对时不会甩到身后', () => {
    const facing = new SceneFacing();
    let yaw = 0;
    for (let i = 0; i < 180; i += 1) yaw = facing.apply('behavior.work-focus', 2.5, Math.PI, 0.1, 1 / 30);
    expect(yaw - 2.5).toBeCloseTo(facing.delta, 6);
    expect(Math.abs(facing.delta)).toBeLessThan(0.2);
  });
});
