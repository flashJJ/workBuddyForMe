import { describe, expect, it } from 'vitest';
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import { PET_ATTENTION_MAX_TTL_MS, petAttentionEnvelopeSchema } from '@wbfm/shared/pet';
import { ExternalAttentionRelay } from './external-target';

const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 4, observedAt: 1000,
  displays: [{
    displayId: '1', geometryVersion: 4, scaleFactor: 1.5, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 2880, height: 1620 },
    workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1000,
  }],
};
const binding = { now: 1500, windowGeneration: 2, geometry };
const base = { attentionId: 'a1', generation: 1, observedAt: 1000, expiresAt: 2000 };
const yaw = { ...base, kind: 'yaw' as const, source: 'task' as const, yaw: 0.4 };
const point = {
  ...base, kind: 'screen-point' as const, source: 'user' as const,
  point: {
    space: 'dipGlobal' as const, x: 100, y: 200, displayId: '1',
    scaleFactor: 1.5, geometryVersion: 4, observedAt: 1000,
  },
};
const rect = {
  ...base, kind: 'screen-rect' as const, source: 'environment' as const,
  rect: {
    space: 'dipGlobal' as const, x: 100, y: 200, width: 300, height: 200, displayId: '1',
    scaleFactor: 1.5, geometryVersion: 4, observedAt: 1000,
  },
};

describe('ExternalAttentionRelay', () => {
  it('接受合法 yaw/屏幕目标并绑定窗口与几何代际', () => {
    const relay = new ExternalAttentionRelay();
    expect(relay.set(yaw, binding)).toBe(true);
    expect(relay.current()).toMatchObject({ windowGeneration: 2, geometryVersion: 4, target: yaw });
    expect(petAttentionEnvelopeSchema.safeParse(relay.current()).success).toBe(true);

    const screen = new ExternalAttentionRelay();
    expect(screen.set(point, binding)).toBe(true);
    expect(screen.current()?.target).toEqual(point);
    expect(screen.set(rect, binding)).toBe(true);
    expect(screen.current()?.target).toEqual(rect);
  });

  it('屏幕目标必须匹配当前 displayId/geometryVersion/scaleFactor，缺失几何 fail closed', () => {
    for (const raw of [
      { ...point, point: { ...point.point, displayId: '2' } },
      { ...point, point: { ...point.point, geometryVersion: 3 } },
      { ...point, point: { ...point.point, scaleFactor: 1 } },
      { ...rect, rect: { ...rect.rect, geometryVersion: 3 } },
    ]) {
      const relay = new ExternalAttentionRelay();
      expect(relay.set(raw, binding)).toBe(false);
      expect(relay.current()).toBeNull();
    }
    const noGeometry = new ExternalAttentionRelay();
    expect(noGeometry.set(point, { ...binding, geometry: null })).toBe(false);
    expect(noGeometry.set(yaw, { ...binding, geometry: null })).toBe(false);
    expect(noGeometry.current()).toBeNull();
  });

  it('非法目标不改写既有状态：来源、TTL、坐标与 schema 错误均拒绝', () => {
    const relay = new ExternalAttentionRelay();
    expect(relay.set(yaw, binding)).toBe(true);
    const before = relay.current();
    for (const raw of [
      { ...yaw, source: 'debug' },
      { ...yaw, source: 'privacy', expiresAt: null },
      { ...yaw, expiresAt: 1000 + PET_ATTENTION_MAX_TTL_MS + 1 },
      { ...point, point: { ...point.point, x: 2_000_000 } },
      { ...point, point: { ...point.point, space: 'physicalGlobal' } },
      { ...yaw, generation: -1 },
      null,
    ]) {
      expect(relay.set(raw, binding)).toBe(false);
      expect(relay.current()).toEqual(before);
    }
  });

  it('旧 generation 或同代际换 ID 被拒绝，新代际更新', () => {
    const relay = new ExternalAttentionRelay();
    expect(relay.set({ ...yaw, generation: 3, attentionId: 'a3' }, binding)).toBe(true);
    expect(relay.set({ ...yaw, generation: 2, attentionId: 'a2' }, binding)).toBe(false);
    expect(relay.set({ ...yaw, generation: 3, attentionId: 'other' }, binding)).toBe(false);
    expect(relay.set({ ...yaw, generation: 3, attentionId: 'a3' }, binding)).toBe(true);
    expect(relay.set({ ...yaw, generation: 4, attentionId: 'a4' }, binding)).toBe(true);
    expect(relay.current()?.target).toMatchObject({ generation: 4, attentionId: 'a4' });
  });

  it('clear 产出 null 目标并保留代际基线；reset 清空基线供新会话复用', () => {
    const relay = new ExternalAttentionRelay();
    expect(relay.set({ ...yaw, generation: 2, attentionId: 'a2' }, binding)).toBe(true);
    const cleared = relay.clear(binding);
    expect(cleared).toEqual({ windowGeneration: 2, geometryVersion: 4, target: null });
    expect(relay.current()).toBeNull();
    expect(relay.set({ ...yaw, generation: 1, attentionId: 'old' }, binding)).toBe(false);
    expect(relay.set({ ...yaw, generation: 3, attentionId: 'a3' }, binding)).toBe(true);
    relay.reset();
    expect(relay.current()).toBeNull();
    expect(relay.set({ ...yaw, generation: 1, attentionId: 'fresh' }, binding)).toBe(true);
  });
});
