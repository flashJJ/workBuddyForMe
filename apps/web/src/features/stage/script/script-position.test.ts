import { describe, expect, it } from 'vitest';
import type { Scene } from '@wbfm/shared/schemas';
import { buildScriptCast } from './script-cast';
import { initialStagePositions, NEAR_STAND_GAP, resolveMovePosition, scriptLayoutPlacement } from './script-position';

/** xuetuan=center(0.5)，rankaluli=left(0.21) */
const cast = buildScriptCast(['xuetuan', 'rankaluli']);

function sceneWithPositions(positions?: Record<string, { x: number; z: number }>): Scene {
  return {
    id: 'e2e.positions',
    schemaVersion: 2,
    triggers: [],
    priority: 2,
    cooldownMs: 0,
    interrupt: 'all',
    showType: 'dialogue',
    cast: ['actor:xuetuan', 'actor:rankaluli'],
    ...(positions ? { stage: { positions } } : {}),
    beats: [],
  } as unknown as Scene;
}

describe('initialStagePositions（M5 真机 R3 站位）', () => {
  it('按 scene.stage.positions 的米制坐标落位', () => {
    const next = initialStagePositions(
      sceneWithPositions({
        'actor:xuetuan': { x: 0.9, z: 0.25 },
        'actor:rankaluli': { x: -0.9, z: 0.25 },
      }),
      cast,
    );
    expect(next.center!.x).toBeCloseTo(0.6875, 3);
    expect(next.left!.x).toBeCloseTo(0.3125, 3);
    expect(next.center!.y).toBeCloseTo(0.64, 3);
  });

  it('未声明 positions 时沿用槽位默认站位', () => {
    const next = initialStagePositions(sceneWithPositions(), cast);
    expect(next.center).toMatchObject({ x: 0.5 });
    expect(next.left).toMatchObject({ x: 0.21 });
  });
});

describe('resolveMovePosition（M5 真机 R3 穿模修复）', () => {
  it('near：靠近对手时保持最小水平间距', () => {
    const next = resolveMovePosition(
      { kind: 'move', to: { near: 'actor:rankaluli' } },
      cast,
      {},
      'center',
    );
    expect(next).not.toBeNull();
    expect(Math.abs(next!.x - 0.21)).toBeGreaterThanOrEqual(NEAR_STAND_GAP - 0.001);
    expect(next!.y).toBe(0.66);
  });

  it('near：右侧角色靠近左侧时落在对手右侧', () => {
    const next = resolveMovePosition(
      { kind: 'move', to: { near: 'actor:rankaluli' } },
      cast,
      { center: { x: 0.79, y: 0.66, scale: 1 } },
      'center',
    );
    expect(next!.x).toBeCloseTo(0.51, 3);
  });

  it('near：贴左边时翻到另一侧且不越界', () => {
    const next = resolveMovePosition(
      { kind: 'move', to: { near: 'actor:rankaluli' } },
      cast,
      {
        left: { x: 0.05, y: 0.66, scale: 0.92 },
        center: { x: 0.02, y: 0.66, scale: 1 },
      },
      'center',
    );
    expect(next!.x).toBeCloseTo(0.35, 3);
  });

  it('slot 与绝对坐标仍按原规则', () => {
    const solo = buildScriptCast(['xuetuan']);
    const slot = resolveMovePosition({ kind: 'move', to: { slot: 'left' } }, solo, {}, 'center');
    expect(slot).toMatchObject({ x: 0.21 });
    const point = resolveMovePosition({ kind: 'move', to: { x: 1, z: 0 } }, solo, {}, 'center');
    expect(point!.x).toBeCloseTo(0.6, 3);
    expect(point!.y).toBeCloseTo(0.66, 3);
  });

  it('slot center 与他人重叠时自动避让（skit 中段）', () => {
    const three = buildScriptCast(['xuetuan', 'rankaluli', 'feibi']);
    const next = resolveMovePosition(
      { kind: 'move', to: { slot: 'center' } },
      three,
      {
        left: { x: 0.5, y: 0.66, scale: 0.92 },
        center: { x: 0.208, y: 0.66, scale: 1 },
        right: { x: 0.792, y: 0.66, scale: 0.92 },
      },
      'center',
    );
    expect(Math.abs(next!.x - 0.5)).toBeGreaterThanOrEqual(NEAR_STAND_GAP - 0.001);
  });
});

describe('scriptLayoutPlacement（v6.16 滚轮缩放合并）', () => {
  const base = { x: 0.2, y: 0.66, scale: 0.92 };

  it('走位取剧本，缩放取滚轮写入的 payload 槽位', () => {
    expect(scriptLayoutPlacement(base, 1.4)).toEqual({ ...base, scale: 1.4 });
  });

  it('缺省缩放时直接复用剧本站位引用', () => {
    expect(scriptLayoutPlacement(base, undefined)).toBe(base);
  });

  it('没有剧本站位时返回 null（走默认布局）', () => {
    expect(scriptLayoutPlacement(undefined, 1.2)).toBeNull();
  });
});
