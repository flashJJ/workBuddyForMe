import { describe, expect, it } from 'vitest';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  applyExternalAttentionEnvelope,
  createExternalAttentionTracker,
} from './external-attention';

const context: PetSpatialContext = {
  windowGeneration: 2, x: 0, y: 0, width: 270, height: 480,
  displayId: '1', geometryVersion: 4, scaleFactor: 1.5, observedAt: 1,
};
const base = { attentionId: 'a1', generation: 1, observedAt: 1000, expiresAt: 2000 };
const yaw = {
  ...base, kind: 'yaw' as const, source: 'task' as const, yaw: 0.3,
};
const screenPoint = {
  ...base, kind: 'screen-point' as const, source: 'user' as const,
  point: {
    space: 'dipGlobal' as const, x: 100, y: 200, displayId: '1',
    scaleFactor: 1.5, geometryVersion: 4, observedAt: 1000,
  },
};
const envelope = (target: unknown, overrides: Record<string, unknown> = {}) => ({
  windowGeneration: 2, geometryVersion: 4, target, ...overrides,
});

describe('外部注意力 envelope 渲染层校验', () => {
  it('绑定窗口与几何代际后接受合法 yaw/屏幕目标', () => {
    const tracker = createExternalAttentionTracker();
    expect(applyExternalAttentionEnvelope(tracker, envelope(yaw), context)).toBe(true);
    expect(tracker.target).toEqual(yaw);
    expect(applyExternalAttentionEnvelope(tracker, envelope(screenPoint), context)).toBe(true);
    expect(tracker.target).toEqual(screenPoint);
  });

  it('拒绝非法 schema、错窗口代际、错几何代际与缺少上下文', () => {
    const tracker = createExternalAttentionTracker();
    expect(applyExternalAttentionEnvelope(tracker, { ...envelope(yaw), extra: 1 }, context)).toBe(false);
    expect(applyExternalAttentionEnvelope(tracker, envelope(yaw, { windowGeneration: 1 }), context)).toBe(false);
    expect(applyExternalAttentionEnvelope(tracker, envelope(yaw, { geometryVersion: 3 }), context)).toBe(false);
    expect(applyExternalAttentionEnvelope(tracker, envelope(yaw), null)).toBe(false);
    expect(applyExternalAttentionEnvelope(tracker, envelope(yaw, { windowGeneration: -1 }), context)).toBe(false);
    expect(tracker.target).toBeNull();
  });

  it('旧 generation 或同代际换 ID 被忽略，新代际更新', () => {
    const tracker = createExternalAttentionTracker();
    expect(applyExternalAttentionEnvelope(tracker, envelope({ ...yaw, generation: 3, attentionId: 'a3' }), context)).toBe(true);
    expect(applyExternalAttentionEnvelope(tracker, envelope({ ...yaw, generation: 2, attentionId: 'a2' }), context)).toBe(false);
    expect(applyExternalAttentionEnvelope(tracker, envelope({ ...yaw, generation: 3, attentionId: 'other' }), context)).toBe(false);
    expect(tracker.target).toMatchObject({ generation: 3, attentionId: 'a3' });
    expect(applyExternalAttentionEnvelope(tracker, envelope({ ...yaw, generation: 4, attentionId: 'a4' }), context)).toBe(true);
    expect(tracker.target).toMatchObject({ generation: 4, attentionId: 'a4' });
  });

  it('清除事件置空外部目标，且不因缺少上下文失效', () => {
    const tracker = createExternalAttentionTracker();
    expect(applyExternalAttentionEnvelope(tracker, envelope(yaw), context)).toBe(true);
    expect(applyExternalAttentionEnvelope(tracker, envelope(null), null)).toBe(true);
    expect(tracker.target).toBeNull();
    expect(applyExternalAttentionEnvelope(tracker, envelope({ ...yaw, generation: 1, attentionId: 'old' }), context)).toBe(false);
    expect(applyExternalAttentionEnvelope(tracker, envelope({ ...yaw, generation: 2, attentionId: 'a2' }), context)).toBe(true);
  });
});
