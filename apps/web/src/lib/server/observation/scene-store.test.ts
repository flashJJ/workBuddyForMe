import { describe, expect, it } from 'vitest';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import { OBSERVATION_SCENE_TTL_MS } from '@wbfm/shared/schemas';
import { createObservationSceneStore } from './scene-store';

function scene(overrides: Partial<ObservationSceneSummary> = {}): ObservationSceneSummary {
  return {
    at: 1_000,
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:abc12345',
    summary: '用户在编辑器写文档',
    salience: 'normal',
    sensitive: false,
    targets: [],
    ...overrides,
  };
}

describe('observation scene store（v7.67 M3 短 TTL 内存 store）', () => {
  it('写入后可读，超过 120 秒过期自动失效；新场景覆盖旧值', () => {
    const store = createObservationSceneStore();
    expect(store.set(scene(), 1_000)).toBe(true);
    expect(store.get(1_000 + OBSERVATION_SCENE_TTL_MS)?.summary).toBe('用户在编辑器写文档');
    expect(store.get(1_000 + OBSERVATION_SCENE_TTL_MS + 1)).toBeNull();
    store.set(scene({ summary: '第二场景' }), 5_000);
    expect(store.get(5_100)?.summary).toBe('第二场景');
    store.clear();
    expect(store.get(5_100)).toBeNull();
  });

  it('敏感/非法场景被拒绝并清空旧场景，不保留旧摘要', () => {
    const store = createObservationSceneStore();
    store.set(scene(), 1_000);
    expect(store.set(scene({ sensitive: true }), 2_000)).toBe(false);
    expect(store.get(2_000)).toBeNull();
    store.set(scene(), 3_000);
    expect(store.set(null, 3_100)).toBe(false);
    expect(store.get(3_100)).toBeNull();
    expect(store.set({ summary: 'bad' } as unknown as ObservationSceneSummary, 4_000)).toBe(false);
    expect(store.set(scene(), 5_000)).toBe(true);
    expect(store.get(10_000)?.summary).toBe('用户在编辑器写文档');
  });
});
