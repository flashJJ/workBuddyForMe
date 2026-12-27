import { describe, expect, it } from 'vitest';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import { OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS, OBSERVATION_PROACTIVE_MIN_INTERVAL_MS } from '@wbfm/shared/schemas';
import { createObservationResponder } from './observation-responder';
import { createClientObservationSceneStore } from './observation-scene-store';

function scene(overrides: Partial<ObservationSceneSummary> = {}): ObservationSceneSummary {
  return {
    at: 10_000,
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:aaa111',
    summary: '用户在编辑器写文档',
    salience: 'normal',
    sensitive: false,
    targets: [],
    ...overrides,
  };
}

describe('observation responder（v7.67 M3 气泡门控）', () => {
  it('值得展示的场景展示一次；同指纹冷却期内重复不刷屏', () => {
    const responder = createObservationResponder();
    const now = 10_000;
    expect(responder.consider(scene(), now)?.summary).toBe('用户在编辑器写文档');
    expect(responder.consider(scene({ at: now + 1 }), now + 1)).toBeNull();
    // 换指纹仍受全局最小间隔约束（5 分钟）
    expect(responder.consider(scene({ at: now + 2, fingerprint: 'obs:bbb222' }), now + 2)).toBeNull();
    // 同一指纹冷却结束后可展示
    const later = now + OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS + 1;
    expect(responder.consider(scene({ at: later }), later)?.summary).toBe('用户在编辑器写文档');
  });

  it('低重要度/敏感/让位门控（含会议/全屏/隐私）保持静默；无场景不展示', () => {
    const responder = createObservationResponder();
    expect(responder.consider(null, 10_000)).toBeNull();
    expect(responder.consider(scene({ salience: 'low' }), 10_000)).toBeNull();
    expect(responder.consider(scene({ sensitive: true }), 10_000)).toBeNull();
    expect(responder.consider(scene(), 10_000, { quiet: true })).toBeNull();
    expect(responder.consider(scene(), 10_000, { typing: true })).toBeNull();
    expect(responder.consider(scene(), 10_000, { meeting: true })).toBeNull();
    expect(responder.consider(scene(), 10_000, { fullscreen: true })).toBeNull();
    expect(responder.consider(scene(), 10_000, { privacy: true })).toBeNull();
    expect(responder.consider(scene(), 10_000, { userPaused: true })).toBeNull();
    expect(responder.consider(scene(), 10_000, { occupied: true })).toBeNull();
    expect(responder.consider(scene({ at: 1 }), 1 + 120_001)).toBeNull();
  });

  it('显式单次请求绕过主动冷却/低重要度，但仍受敏感/TTL/让位约束，且记账防紧随重复', () => {
    const responder = createObservationResponder();
    const now = 20_000;
    expect(responder.consider(scene({ salience: 'low' }), now, {}, 'user_once')?.summary)
      .toBe('用户在编辑器写文档');
    // 紧随其后的主动定时观察同指纹被冷却拦截
    expect(responder.consider(scene({ at: now + 1 }), now + 1, {}, 'scheduled')).toBeNull();
    // 再次显式请求可绕过冷却
    expect(responder.consider(scene({ at: now + 200 }), now + 200, {}, 'user_once')).not.toBeNull();
    expect(responder.consider(scene({ sensitive: true }), now + 300, {}, 'user_once')).toBeNull();
    expect(responder.consider(scene({ at: now + 400 - 120_001 }), now + 400, {}, 'user_once')).toBeNull();
    expect(responder.consider(scene({ at: now + 500 }), now + 500, { quiet: true }, 'user_once')).toBeNull();
  });

  it('全局最小间隔后可展示新指纹；clear 重置冷却', () => {
    const responder = createObservationResponder();
    const now = 100_000;
    expect(responder.consider(scene({ at: now }), now)).not.toBeNull();
    const next = now + OBSERVATION_PROACTIVE_MIN_INTERVAL_MS + 1;
    expect(responder.consider(scene({ at: next, fingerprint: 'obs:ccc333' }), next)?.fingerprint).toBe('obs:ccc333');
    responder.clear();
    const after = next + 1;
    expect(responder.consider(scene({ at: after, fingerprint: 'obs:ccc333' }), after)).not.toBeNull();
  });

  it('客户端短 TTL store：过期/敏感/清除即失效', () => {
    let now = 1_000;
    const store = createClientObservationSceneStore(() => now);
    expect(store.set(scene({ at: 1_000 }))).toBe(true);
    expect(store.get()?.summary).toBe('用户在编辑器写文档');
    now += 120_001;
    expect(store.get()).toBeNull();
    store.set(scene({ at: now }));
    expect(store.set(scene({ at: now, sensitive: true }))).toBe(false);
    expect(store.get()).toBeNull();
  });
});
