import { describe, expect, it } from 'vitest';
import {
  PET_ATTENTION_MAX_ABS_COORD,
  PET_ATTENTION_MAX_RECT_SIZE,
  PET_ATTENTION_MAX_TTL_MS,
  isStaleAttentionTarget,
  petAttentionEnvelopeSchema,
  sanitizeExternalAttentionTarget,
} from './index';

const base = { attentionId: 'a1', generation: 1, observedAt: 1000, expiresAt: 2000 };
const yaw = { ...base, kind: 'yaw' as const, source: 'task' as const, yaw: 0.5 };
const point = {
  ...base,
  kind: 'screen-point' as const,
  source: 'user' as const,
  point: {
    space: 'dipGlobal' as const, x: 100, y: 200, displayId: 'd1',
    scaleFactor: 1.5, geometryVersion: 2, observedAt: 1000,
  },
};
const rect = {
  ...base,
  kind: 'screen-rect' as const,
  source: 'environment' as const,
  rect: {
    space: 'dipGlobal' as const, x: 100, y: 200, width: 300, height: 200, displayId: 'd1',
    scaleFactor: 1.5, geometryVersion: 2, observedAt: 1000,
  },
};

describe('v7.7 外部注意力目标边界', () => {
  it('接受合法 yaw 与 dipGlobal 屏幕目标，保留原代际与 TTL', () => {
    expect(sanitizeExternalAttentionTarget(yaw, 1500)).toEqual(yaw);
    expect(sanitizeExternalAttentionTarget(point, 1500)).toEqual(point);
    expect(sanitizeExternalAttentionTarget(rect, 1500)).toEqual(rect);
  });

  it('拒绝非外部来源、无 TTL、已过期与超大 TTL', () => {
    for (const source of ['debug', 'privacy', 'sleep'] as const) {
      expect(sanitizeExternalAttentionTarget({ ...yaw, source }, 1500)).toBeNull();
    }
    expect(sanitizeExternalAttentionTarget({ ...yaw, expiresAt: null, source: 'privacy' }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget(yaw, 2000)).toBeNull();
    expect(sanitizeExternalAttentionTarget(
      { ...yaw, expiresAt: 1000 + PET_ATTENTION_MAX_TTL_MS + 1 }, 1500,
    )).toBeNull();
    expect(sanitizeExternalAttentionTarget({ ...yaw, expiresAt: 1000 }, 1500)).toBeNull();
  });

  it('拒绝非 dipGlobal 屏幕目标、超大坐标/矩形与非法数值', () => {
    expect(sanitizeExternalAttentionTarget({
      ...point,
      point: { ...point.point, space: 'physicalGlobal' },
    }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget({
      ...point,
      point: { ...point.point, x: PET_ATTENTION_MAX_ABS_COORD + 1 },
    }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget({
      ...point,
      point: { ...point.point, y: -(PET_ATTENTION_MAX_ABS_COORD + 1) },
    }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget({
      ...rect,
      rect: { ...rect.rect, width: PET_ATTENTION_MAX_RECT_SIZE + 1 },
    }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget({
      ...rect,
      rect: { ...rect.rect, height: PET_ATTENTION_MAX_RECT_SIZE + 1 },
    }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget({
      ...point,
      point: { ...point.point, x: Number.NaN },
    }, 1500)).toBeNull();
    expect(sanitizeExternalAttentionTarget({ ...yaw, yaw: Number.POSITIVE_INFINITY }, 1500)).toBeNull();
  });

  it('envelope 绑定窗口/几何代际，target=null 表示清除，拒绝额外字段与非法代际', () => {
    expect(petAttentionEnvelopeSchema.parse({
      windowGeneration: 3, geometryVersion: 4, target: yaw,
    }).target).toMatchObject({ attentionId: 'a1', generation: 1 });
    expect(petAttentionEnvelopeSchema.parse({
      windowGeneration: 3, geometryVersion: 4, target: null,
    }).target).toBeNull();
    expect(petAttentionEnvelopeSchema.safeParse({
      windowGeneration: 3, geometryVersion: 4, target: yaw, extra: true,
    }).success).toBe(false);
    expect(petAttentionEnvelopeSchema.safeParse({
      windowGeneration: -1, geometryVersion: 4, target: null,
    }).success).toBe(false);
    expect(petAttentionEnvelopeSchema.safeParse({
      windowGeneration: 3, target: null,
    }).success).toBe(false);
  });

  it('旧 generation 或同代际换 attentionId 判为陈旧，新代际放行', () => {
    const seen = { generation: 3, attentionId: 'a3' };
    expect(isStaleAttentionTarget(undefined, { generation: 1, attentionId: 'a1' })).toBe(false);
    expect(isStaleAttentionTarget(seen, { generation: 2, attentionId: 'a2' })).toBe(true);
    expect(isStaleAttentionTarget(seen, { generation: 3, attentionId: 'other' })).toBe(true);
    expect(isStaleAttentionTarget(seen, { generation: 3, attentionId: 'a3' })).toBe(false);
    expect(isStaleAttentionTarget(seen, { generation: 4, attentionId: 'a4' })).toBe(false);
  });
});
