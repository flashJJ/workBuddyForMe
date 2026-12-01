import { describe, expect, it } from 'vitest';
import {
  STAGE_LIGHTING_MAX_DYNAMIC_LIGHTS,
  STAGE_LIGHTING_RIGS,
  STAGE_LIGHTING_STYLES,
  lightingForShowType,
  lightingRigFor,
  resolveSceneLighting,
} from './lighting';

describe('灯光情绪预设（M2 T2.4）', () => {
  it('三套灯光 + none 都有样式，透明度不会盖住角色', () => {
    for (const preset of ['warm', 'cool', 'spot', 'none'] as const) {
      const style = STAGE_LIGHTING_STYLES[preset];
      expect(style.opacity).toBeGreaterThanOrEqual(0);
      expect(style.opacity).toBeLessThanOrEqual(0.25);
      expect(style.blendMode.length).toBeGreaterThan(0);
      expect(style.filter.length).toBeGreaterThan(0);
    }
    expect(STAGE_LIGHTING_STYLES.none.opacity).toBe(0);
    // 深色舞台背景上 warm 必须用 screen，否则 soft-light 几乎不可见
    expect(STAGE_LIGHTING_STYLES.warm.blendMode).toBe('screen');
  });

  it('ShowType 派生默认灯光', () => {
    expect(lightingForShowType('dialogue')).toBe('warm');
    expect(lightingForShowType('skit')).toBe('warm');
    expect(lightingForShowType('song')).toBe('spot');
    expect(lightingForShowType('dance')).toBe('cool');
  });

  it('显式 stage.lighting 优先于 ShowType', () => {
    expect(resolveSceneLighting('song')).toBe('spot');
    expect(resolveSceneLighting('song', 'cool')).toBe('cool');
    expect(resolveSceneLighting('dance', 'none')).toBe('none');
  });

  it('v6.2 M4：观众偏好介于显式声明与 ShowType 默认之间', () => {
    expect(resolveSceneLighting('song', undefined, 'warm')).toBe('warm');
    expect(resolveSceneLighting('song', undefined, null)).toBe('spot');
    // 场景显式声明仍然最优先
    expect(resolveSceneLighting('song', 'cool', 'warm')).toBe('cool');
  });

  it('v6.2 M0：真实灯光 rig 覆盖四档且不超动态灯预算', () => {
    for (const preset of ['warm', 'cool', 'spot', 'none'] as const) {
      const rig = lightingRigFor(preset);
      expect(rig.hemisphere.intensity).toBeGreaterThanOrEqual(0);
      expect(rig.key.intensity).toBeGreaterThanOrEqual(0);
      expect(rig.rim.intensity).toBeGreaterThanOrEqual(0);
      expect(rig.key.position).toHaveLength(3);
      // 半球 + 主光 + 轮廓光 = 3，等于上限
      expect(STAGE_LIGHTING_MAX_DYNAMIC_LIGHTS).toBe(3);
    }
    // 追光主光最强、无灯时轮廓光关闭
    expect(STAGE_LIGHTING_RIGS.spot.key.intensity).toBeGreaterThan(
      STAGE_LIGHTING_RIGS.warm.key.intensity,
    );
    expect(STAGE_LIGHTING_RIGS.none.rim.intensity).toBe(0);
  });
});
