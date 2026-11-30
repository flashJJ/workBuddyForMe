import { describe, expect, it } from 'vitest';
import { STAGE_LIGHTING_STYLES, lightingForShowType, resolveSceneLighting } from './lighting';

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
});
