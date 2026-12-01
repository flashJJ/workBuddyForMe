import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STAGE_PREFERENCES,
  STAGE_OUTFIT_IDS,
  stagePreferencesSchema,
} from './stage-preferences';

describe('v6.2 M4：舞台偏好契约', () => {
  it('默认跟随剧本，衣橱为默认服装', () => {
    expect(DEFAULT_STAGE_PREFERENCES).toEqual({
      camera: null,
      lighting: null,
      outfit: 'default',
    });
  });

  it('接受四档灯光 / 五档镜头 / 衣橱试点 id', () => {
    expect(
      stagePreferencesSchema.parse({ camera: 'close', lighting: 'spot', outfit: 'xuetuan-night' }),
    ).toEqual({ camera: 'close', lighting: 'spot', outfit: 'xuetuan-night' });
    for (const outfit of STAGE_OUTFIT_IDS) {
      expect(stagePreferencesSchema.parse({ outfit }).outfit).toBe(outfit);
    }
    expect(stagePreferencesSchema.parse({ camera: null, lighting: null })).toEqual({
      camera: null,
      lighting: null,
    });
  });

  it('拒绝未知镜头/灯光/衣橱', () => {
    expect(stagePreferencesSchema.safeParse({ camera: 'dolly' }).success).toBe(false);
    expect(stagePreferencesSchema.safeParse({ lighting: 'neon' }).success).toBe(false);
    expect(stagePreferencesSchema.safeParse({ outfit: 'unknown' }).success).toBe(false);
  });
});
