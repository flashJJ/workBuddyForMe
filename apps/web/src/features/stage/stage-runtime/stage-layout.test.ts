import { describe, expect, it } from 'vitest';
import type { StageScenePayload, StageSlot } from '@wbfm/shared/schemas';
import {
  ACTOR_BASE_HEIGHT_RATIO,
  NON_FOCUS_FILTER,
  clampActorScale,
  clampRatio,
  clampSceneZoom,
  computeActorLayout,
  DEFAULT_SLOT_PLACEMENTS,
  meetingPosition,
  resolvePlacement,
  slotScaleFromLayout,
  stageFacingYaw,
  STAGE_FACING_MAX_YAW,
} from './stage-layout';
import { defaultScenePayload } from '../stage-view/stage-defaults';

function payload(over: Partial<StageScenePayload> = {}): StageScenePayload {
  return { ...defaultScenePayload(), ...over };
}

describe('v1.9 舞台布局纯函数', () => {
  it('默认站位：中槽居中略高、左右对称靠侧', () => {
    const left = resolvePlacement('left', payload());
    const right = resolvePlacement('right', payload());
    expect(left.x).toBe(DEFAULT_SLOT_PLACEMENTS.left.x);
    expect(right.x).toBe(1 - DEFAULT_SLOT_PLACEMENTS.left.x);
    expect(DEFAULT_SLOT_PLACEMENTS.center.x).toBe(0.5);
  });

  it('会议窄屏缩小并上移，宽屏默认坐标保持不变', () => {
    expect(meetingPosition(0, 2)).toEqual({ x: 0.31, y: 0.66, scale: 0.96 });
    expect(meetingPosition(1, 2, true)).toEqual({ x: 0.73, y: 0.47, scale: 0.56 });
    expect(meetingPosition(3, 4, true)).toMatchObject({ x: 0.84, y: 0.49, scale: 0.43 });
    const narrow = computeActorLayout('left', payload(), null, meetingPosition(0, 2, true));
    expect(narrow.heightVh).toBeLessThan(50);
  });

  it('相对位置朝向：左右向内、中间正向，拖拽后重算', () => {
    expect(stageFacingYaw(21, [50, 79])).toBeCloseTo(STAGE_FACING_MAX_YAW);
    expect(stageFacingYaw(79, [21, 50])).toBeCloseTo(-STAGE_FACING_MAX_YAW);
    expect(stageFacingYaw(50, [21, 79])).toBe(0);
    expect(stageFacingYaw(100, [100])).toBe(0);
    expect(stageFacingYaw(20, [80])).toBeCloseTo(STAGE_FACING_MAX_YAW);
    expect(stageFacingYaw(80, [20])).toBeCloseTo(-STAGE_FACING_MAX_YAW);
    expect(stageFacingYaw(45, [50])).toBe(0);
  });

  it('场景 slots 覆盖优先生效，缺省回落默认', () => {
    const p = payload({ slots: { center: { x: 0.6, y: 0.5, scale: 1.2 } } });
    expect(resolvePlacement('center', p).x).toBe(0.6);
    expect(resolvePlacement('left', p).x).toBe(DEFAULT_SLOT_PLACEMENTS.left.x);
  });

  it('聚焦槽放大 1.12 且无滤镜；非聚焦槽降饱和；zIndex 聚焦最前', () => {
    const p = payload();
    const focused = computeActorLayout('center', p, 'center');
    const other = computeActorLayout('left', p, 'center');
    expect(focused.focused).toBe(true);
    expect(focused.filter).toBe('none');
    expect(focused.zIndex).toBeGreaterThan(other.zIndex);
    expect(other.filter).toBe(NON_FOCUS_FILTER);
    // 高度差即聚焦系数 1.12
    expect(focused.heightVh / other.heightVh).toBeCloseTo(1.12 / (other.scale / focused.scale) * 1, 0);
    expect(focused.heightVh).toBeCloseTo(ACTOR_BASE_HEIGHT_RATIO * 100 * 1.12, 5);
  });

  it('散焦（focus=null）时全员同权、无滤镜', () => {
    const p = payload();
    for (const slot of ['left', 'center', 'right'] as StageSlot[]) {
      const layout = computeActorLayout(slot, p, null);
      expect(layout.filter).toBe('none');
      expect(layout.focused).toBe(false);
    }
  });

  it('sceneZoom 与槽位 scale 共同决定高度', () => {
    const p = payload({ sceneZoom: 1.2, slots: { left: { x: 0.2, y: 0.7, scale: 0.8 } } });
    const left = computeActorLayout('left', p, null);
    expect(left.heightVh).toBeCloseTo(ACTOR_BASE_HEIGHT_RATIO * 100 * 1.2 * 0.8, 5);
  });

  it('宽度恒为高度×固定宽高比', () => {
    const layout = computeActorLayout('center', payload(), 'center');
    expect(layout.widthVh / layout.heightVh).toBeCloseTo(0.56, 5);
  });

  it('clamp 系列夹紧越界值', () => {
    expect(clampActorScale(3)).toBe(1.6);
    expect(clampActorScale(0.1)).toBe(0.6);
    expect(clampSceneZoom(0.2)).toBe(0.7);
    expect(clampSceneZoom(2)).toBe(1.3);
    expect(clampRatio(-1)).toBe(0.05);
    expect(clampRatio(2)).toBe(0.95);
  });

  it('v6.11 缩放覆盖：倍率乘进高度，过渡时长写入布局', () => {
    const layout = computeActorLayout('center', payload(), 'center', null, {
      scale: 1.5,
      durationMs: 1200,
      ease: 'linear',
    });
    expect(layout.heightVh).toBeCloseTo(ACTOR_BASE_HEIGHT_RATIO * 100 * 1.12 * 1.5, 5);
    expect(layout.scaleOverride).toBe(1.5);
    expect(layout.transition).toContain('1200ms linear');
    // 无覆盖时保持原过渡
    expect(computeActorLayout('center', payload(), 'center').scaleOverride).toBe(1);
  });

  it('v6.11 放大时优先保头顶：中心下移，脚可落到画外', () => {
    const tall = computeActorLayout('center', payload(), null, null, { scale: 1.8 });
    expect(tall.heightVh).toBeGreaterThan(100);
    // 头顶（中心 - 半高）仍在画内
    expect(tall.topPct - tall.heightVh / 2).toBeGreaterThanOrEqual(2);
    const small = computeActorLayout('center', payload(), null, null, { scale: 0.8 });
    expect(small.topPct).toBeCloseTo(DEFAULT_SLOT_PLACEMENTS.center.y * 100, 5);
  });

  it('v6.11 滚轮反推基础 scale 时除掉剧本覆盖，避免二次相乘', () => {
    const layout = computeActorLayout('center', payload(), null, null, { scale: 1.5 });
    expect(slotScaleFromLayout(layout)).toBeCloseTo(DEFAULT_SLOT_PLACEMENTS.center.scale, 5);
  });

  it('v6.12 客串隐藏走 filter opacity，显示态不残留 opacity', () => {
    const hidden = computeActorLayout('guest1', payload(), null, null, {
      scale: 0.82,
      opacity: 0,
      durationMs: 600,
    });
    expect(hidden.filter).toContain('opacity(0.000)');
    expect(hidden.heightVh).toBeCloseTo(
      ACTOR_BASE_HEIGHT_RATIO * 100 * DEFAULT_SLOT_PLACEMENTS.guest1.scale * 0.82,
      5,
    );

    const active = computeActorLayout('guest1', payload(), null, null, { scale: 1, opacity: 1 });
    expect(active.filter).not.toContain('opacity(');
  });
});
