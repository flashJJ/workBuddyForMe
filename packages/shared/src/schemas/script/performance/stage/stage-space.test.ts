import { describe, expect, it } from 'vitest';
import {
  STAGE_WALKABLE,
  clampToWalkable,
  facingYawFor,
  isWithinWalkable,
  metersToStageRatio,
  moveDurationMs,
  moveProgress,
  resolveMoveDestination,
  sampleStagePoint,
  stageRatioToMeters,
  stageSlotToPoint,
} from './stage-space';

describe('舞台空间（M2 T2.1）', () => {
  it('槽位映射到米制站位；未知槽位返回 null', () => {
    expect(stageSlotToPoint('left')).toEqual({ x: -1.2, z: 0 });
    expect(stageSlotToPoint('center')).toEqual({ x: 0, z: 0 });
    expect(stageSlotToPoint('farRight')).toEqual({ x: 1.8, z: 0 });
    expect(stageSlotToPoint('missing')).toBeNull();
  });

  it('米制与 2D 百分比可互算', () => {
    const ratio = metersToStageRatio({ x: 1.2, z: 0 });
    expect(ratio.x).toBeCloseTo(0.75, 5);
    expect(stageRatioToMeters(ratio.x).x).toBeCloseTo(1.2, 5);
    expect(metersToStageRatio({ x: 0, z: 1 }).y).toBeCloseTo(0.58, 5);
  });

  it('可行走区域拒绝越界并支持夹紧', () => {
    expect(isWithinWalkable({ x: 0, z: 0 })).toBe(true);
    expect(isWithinWalkable({ x: STAGE_WALKABLE.maxX + 0.1, z: 0 })).toBe(false);
    expect(isWithinWalkable({ x: 0, z: Number.NaN })).toBe(false);
    expect(clampToWalkable({ x: 99, z: -99 })).toEqual({
      x: STAGE_WALKABLE.maxX,
      z: STAGE_WALKABLE.minZ,
    });
  });

  it('解析 v2 目标：槽位 / 坐标 / 越界 / 靠近目标', () => {
    expect(resolveMoveDestination({ kind: 'move', to: { slot: 'right' } }, { x: 0, z: 0 })).toEqual({
      ok: true,
      point: { x: 1.2, z: 0 },
    });
    expect(
      resolveMoveDestination({ kind: 'move', to: { x: 0.5, z: 0.4 } }, { x: 0, z: 0 }),
    ).toEqual({ ok: true, point: { x: 0.5, z: 0.4 } });

    const outOfBounds = resolveMoveDestination(
      { kind: 'move', to: { x: 3.6, z: 0 } },
      { x: 0, z: 0 },
    );
    expect(outOfBounds.ok).toBe(false);
    if (!outOfBounds.ok) expect(outOfBounds.reason).toContain('越界');

    expect(
      resolveMoveDestination({ kind: 'move', to: { near: 'actor:ranka' } }, { x: 0.4, z: 0 }),
    ).toEqual({ ok: true, point: { x: 0.4, z: 0 } });
  });

  it('解析 v1 目标：居中 / 随机 / 远离指针', () => {
    expect(resolveMoveDestination({ kind: 'move', target: 'center' }, { x: 1, z: 0 })).toEqual({
      ok: true,
      point: { x: 0, z: 0 },
    });
    const random = resolveMoveDestination({ kind: 'move', target: 'random' }, { x: 0, z: 0 }, {
      random: () => 1,
    });
    expect(random).toEqual({ ok: true, point: { x: STAGE_WALKABLE.maxX, z: 0 } });
    const away = resolveMoveDestination(
      { kind: 'move', target: 'away-from-pointer' },
      { x: 0, z: 0 },
      { pointerX: 0.5 },
    );
    expect(away).toEqual({ ok: true, point: { x: -0.6, z: 0 } });
  });

  it('朝向：camera 归零、angle 直传、actor 朝目标转身', () => {
    expect(facingYawFor('camera', { x: 0, z: 0 }, { x: 1, z: 0 })).toBe(0);
    expect(facingYawFor({ angle: 0.3 }, { x: 0, z: 0 }, { x: 1, z: 0 })).toBe(0.3);
    expect(facingYawFor({ actor: 'actor:ranka' }, { x: 0, z: 0 }, { x: 1, z: 0 })).toBeCloseTo(
      Math.PI / 2,
      5,
    );
    expect(facingYawFor(undefined, { x: 0, z: 0 }, { x: 1, z: 0 })).toBeNull();
  });

  it('速度档位与平滑插值', () => {
    expect(moveDurationMs('run')).toBe(700);
    expect(moveDurationMs('shuffle')).toBe(2000);
    expect(moveDurationMs('walk', 400)).toBe(400);
    expect(moveDurationMs(undefined, 0)).toBe(0);
    expect(moveProgress(500, 1000)).toBe(0.5);
    expect(moveProgress(2000, 1000)).toBe(1);
    const mid = sampleStagePoint({ x: 0, z: 0 }, { x: 2, z: 1 }, 0.5);
    expect(mid.x).toBeCloseTo(1, 5);
    expect(mid.z).toBeCloseTo(0.5, 5);
    expect(sampleStagePoint({ x: 0, z: 0 }, { x: 2, z: 0 }, 0).x).toBe(0);
    expect(sampleStagePoint({ x: 0, z: 0 }, { x: 2, z: 0 }, 1).x).toBe(2);
  });
});
