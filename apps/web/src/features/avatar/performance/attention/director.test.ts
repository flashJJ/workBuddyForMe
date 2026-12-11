import { describe, expect, it, vi } from 'vitest';
import type { AttentionTarget } from '@wbfm/shared/schemas';
import { AttentionDirector, type AttentionDirectorInput } from './director';
import { attentionAngles } from '../gaze';

function target(overrides: Partial<AttentionTarget> = {}): AttentionTarget {
  return {
    attentionId: 'task-1', generation: 1, source: 'task', kind: 'yaw',
    yaw: 1.1, observedAt: 0, expiresAt: 5_000, ...overrides,
  } as AttentionTarget;
}

const BASE: AttentionDirectorInput = {
  now: 1_000, bodyYaw: 0, lookAtAvailable: true, headAvailable: true,
};

describe('AttentionDirector（pet 唯一仲裁）', () => {
  it('高优先级胜出；释放后恢复未过期的低优先级目标', () => {
    const director = new AttentionDirector();
    director.upsert(target({ source: 'task', attentionId: 'task-1', yaw: 1.1 }));
    director.upsert(target({ source: 'pointer', attentionId: 'pointer-1', generation: 2, yaw: 0.4 }));
    expect(director.select(BASE).attentionId).toBe('task-1');

    director.upsert(target({ source: 'user', attentionId: 'user-1', generation: 3, yaw: -0.7 }));
    expect(director.select({ ...BASE, now: 1_100 }).attentionId).toBe('user-1');
    director.clear('user', 'wrong-id');
    expect(director.select({ ...BASE, now: 1_200 }).attentionId).toBe('user-1');
    director.clear('user', 'user-1', 3);
    expect(director.select({ ...BASE, now: 1_300 }).attentionId).toBe('task-1');
  });

  it('TTL 到期和旧 generation 不能继续驱动 gaze', () => {
    const director = new AttentionDirector();
    director.upsert(target({ expiresAt: 1_500 }));
    expect(director.select(BASE).attentionId).toBe('task-1');
    const expired = director.select({ ...BASE, now: 1_500 });
    expect(expired.attentionId).toBeNull();
    expect(expired.gazeWeight).toBeLessThan(1);

    expect(director.upsert(target({ generation: 0, yaw: 2.8 }))).toBe(false);
    expect(director.upsert(target({ attentionId: 'replacement', generation: 1 }))).toBe(false);
    expect(director.upsert(target({ attentionId: 'new-gen', generation: 2, yaw: 0.8 }))).toBe(true);
    expect(director.select({ ...BASE, now: 1_600 }).bodyYawTarget).toBeCloseTo(0.8, 6);
  });

  it('clear 拒绝旧 generation；clearAll 后平滑释放而非瞬间回正', () => {
    const director = new AttentionDirector();
    director.upsert(target({ generation: 4 }));
    expect(director.clear('task', undefined, 3)).toBe(false);
    director.clear('task', undefined, 4);
    director.upsert(target({ generation: 5 }));
    director.select({ ...BASE, now: 2_000 });
    director.clearAll();
    const first = director.select({ ...BASE, now: 2_100 });
    expect(first.attentionId).toBeNull();
    expect(first.gazeWeight).toBeGreaterThan(0);
    expect(first.bodyYawTarget).toBe(0);
    const later = director.select({ ...BASE, now: 2_600 });
    expect(later.gazeWeight).toBeLessThan(first.gazeWeight);
    expect(later.remainingHeadYaw).not.toBe(first.remainingHeadYaw);
  });

  it('隐私/睡眠优先静默，显式 away 独立保留；movement 不推断 away', () => {
    const director = new AttentionDirector();
    director.upsert(target({ source: 'privacy', attentionId: 'privacy-1', yaw: 0, expiresAt: null }));
    const muted = director.select({ ...BASE, now: 1_000, dt: 0, sleeping: true, explicitFaceAway: false, movementYaw: 1.4 });
    expect(muted.gazeWeight).toBe(0);
    expect(muted.capability).toBe('degraded');
    expect(muted.explicitFaceAway).toBe(false);
    expect(muted.movementYaw).toBe(1.4);

    director.upsert(target({ source: 'task', attentionId: 'task-active', yaw: 1.2 }));
    director.select({ ...BASE, now: 1_200, dt: 0.1 });
    const away = director.select({ ...BASE, now: 1_300, dt: 0.1, sleeping: false, explicitFaceAway: true });
    expect(away.attentionId).toBeNull();
    expect(away.explicitFaceAway).toBe(true);
    expect(away.bodyYawTarget).toBe(Math.PI);
    expect(away.gazeWeight).toBe(0);
  });

  it('屏幕目标只通过 resolver 转方向；缺失/异常时不猜坐标', () => {
    const director = new AttentionDirector();
    const screen = target({ kind: 'screen-point', point: {
      space: 'dipGlobal', x: 10, y: 20, displayId: 'd1', scaleFactor: 1,
      geometryVersion: 1, observedAt: 0,
    } } as Partial<AttentionTarget>);
    director.upsert(screen);
    expect(director.select(BASE).capability).not.toBe('full-body');
    const resolve = vi.fn(() => ({ yaw: 0.9, pitch: 0.1 }));
    const resolved = director.select({ ...BASE, resolveScreenDirection: resolve });
    expect(resolve).toHaveBeenCalledOnce();
    expect(resolved.bodyYawTarget).toBeCloseTo(0.9, 6);
    expect(resolved.remainingHeadPitch).toBeLessThanOrEqual(16 * Math.PI / 180);
  });
});

describe('attentionAngles（剩余角与能力降级）', () => {
  it('身体承担大角度，脊柱/头颈只取剩余且不超限位', () => {
    const result = attentionAngles({ targetYaw: 2.8, bodyYaw: 0 });
    expect(result.spineYaw).toBeCloseTo(8 * Math.PI / 180, 6);
    expect(Math.abs(result.headYaw)).toBeLessThanOrEqual(26 * Math.PI / 180 + 1e-9);
    expect(result.truncated).toBe(true);
    expect(result.capability).toBe('full-body');
    expect(attentionAngles({ targetYaw: 2.8, bodyYaw: 0, bodyYawLimit: 0.6 }).capability).toBe('degraded');
    expect(attentionAngles({ targetYaw: 0.4, bodyYaw: 0, bodyYawLimit: 0.6 }).bodyUnreachable).toBe(false);

    const aligned = attentionAngles({ targetYaw: 1.1, bodyYaw: 1.1 });
    expect(aligned.headYaw).toBe(0);
    expect(aligned.spineYaw).toBe(0);
    expect(aligned.truncated).toBe(false);
  });

  it('无 lookAt/眼骨时降级；NaN 不产生角度', () => {
    expect(attentionAngles({ targetYaw: 1, lookAtAvailable: false, headAvailable: true }).capability).toBe('head-only');
    const noHead = attentionAngles({ targetYaw: 1, lookAtAvailable: false, headAvailable: false });
    expect(noHead.capability).toBe('degraded');
    expect(noHead.headYaw).toBe(0);
    expect(noHead.spineYaw).toBe(0);
    const invalid = attentionAngles({ targetYaw: Number.NaN });
    expect(invalid.headYaw).toBe(0);
    expect(Number.isFinite(invalid.headPitch)).toBe(true);
  });
});
