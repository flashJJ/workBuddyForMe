import { describe, expect, it } from 'vitest';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import {
  OBSERVATION_HIGH_MIN_INTERVAL_MS,
  OBSERVATION_PROACTIVE_MIN_INTERVAL_MS,
  OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS,
} from '@wbfm/shared/schemas';
import {
  createObservationResponder,
  observationGatesSignature,
  resolveObservationHardGate,
  type ObservationResponderGates,
} from './observation-responder';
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

function auditTokens(responder: ReturnType<typeof createObservationResponder>): string[] {
  return responder.getAudit().map((entry) => entry.token);
}

describe('observation responder（v7.68 M1 队列状态机）', () => {
  it('值得展示的场景展示一次；同指纹冷却期内重复出队即跳过并审计；换指纹后可按冷却节奏展示', () => {
    let now = 10_000;
    const responder = createObservationResponder();
    const first = responder.consider(scene({ at: now }), now);
    expect(first).toMatchObject({ priority: 'normal', trigger: 'scheduled' });
    expect(first?.scene.summary).toBe('用户在编辑器写文档');
    responder.releaseSlot();

    // 同指纹冷却中：即使槽空闲也在出队时跳过
    expect(responder.consider(scene({ at: now + 1 }), now + 1)).toBeNull();
    expect(responder.getQueue()).toHaveLength(0);
    expect(auditTokens(responder)).toContain('cooldown-fingerprint');

    // 换指纹：normal 受全局 5 分钟冷却暂缓，留在队列中等待（接近冷却结束时入队，仍在 TTL 内）
    const nearEnd = now + OBSERVATION_PROACTIVE_MIN_INTERVAL_MS - 10_000;
    expect(responder.consider(scene({ at: nearEnd, fingerprint: 'obs:bbb222' }), nearEnd)).toBeNull();
    expect(responder.getQueue()).toHaveLength(1);
    expect(auditTokens(responder)).toContain('deferred-cooldown-global');
    expect(responder.nextWakeAt(nearEnd, {})).toBe(now + OBSERVATION_PROACTIVE_MIN_INTERVAL_MS);

    now += OBSERVATION_PROACTIVE_MIN_INTERVAL_MS;
    const next = responder.drain(now, {});
    expect(next?.scene.fingerprint).toBe('obs:bbb222');
    expect(auditTokens(responder)).toEqual(expect.arrayContaining(['queued', 'surfaced-normal']));
    responder.releaseSlot();

    // 同指纹冷却结束后可展示
    const later = now + OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS + 1;
    const again = responder.consider(scene({ at: later, fingerprint: 'obs:aaa111' }), later);
    expect(again?.scene.fingerprint).toBe('obs:aaa111');
  });

  it('全局 5 分钟冷却只限制 normal：期间高价值 high 仍可立即出队，且 high 有自身 30 秒最短间隔', () => {
    const now = 100_000;
    const responder = createObservationResponder();
    expect(responder.consider(scene({ at: now, fingerprint: 'obs:normal1' }), now)).not.toBeNull();
    responder.releaseSlot();

    // normal 全局冷却期间，不同指纹 high 不被普通事件占用窗口吞掉
    const highAt = now + 1_000;
    const high = responder.consider(
      scene({ at: highAt, salience: 'high', fingerprint: 'obs:high1' }),
      highAt,
    );
    expect(high).toMatchObject({ priority: 'high' });
    responder.releaseSlot();

    // high 最短间隔内再次 high：暂缓保留，不丢弃
    const secondHighAt = highAt + 1_000;
    expect(responder.consider(
      scene({ at: secondHighAt, salience: 'high', fingerprint: 'obs:high2' }),
      secondHighAt,
    )).toBeNull();
    expect(responder.getQueue()).toHaveLength(1);
    expect(responder.getQueue()[0]?.priority).toBe('high');
    expect(auditTokens(responder)).toContain('deferred-cooldown-global');
    expect(responder.nextWakeAt(secondHighAt, {})).toBe(highAt + OBSERVATION_HIGH_MIN_INTERVAL_MS);

    const wake = highAt + OBSERVATION_HIGH_MIN_INTERVAL_MS;
    expect(responder.drain(wake, {})?.scene.fingerprint).toBe('obs:high2');
  });

  it('同指纹 10 分钟冷却对 high / user_once 均不允许绕过', () => {
    const now = 200_000;
    const responder = createObservationResponder();
    expect(responder.consider(
      scene({ at: now, salience: 'high', fingerprint: 'obs:same' }),
      now,
      {},
      'user_once',
    )).not.toBeNull();
    responder.releaseSlot();

    expect(responder.consider(
      scene({ at: now + 1_000, salience: 'high', fingerprint: 'obs:same' }),
      now + 1_000,
    )).toBeNull();
    expect(responder.consider(
      scene({ at: now + 2_000, salience: 'low', fingerprint: 'obs:same' }),
      now + 2_000,
      {},
      'user_once',
    )).toBeNull();
    expect(responder.getQueue()).toHaveLength(0);
    expect(auditTokens(responder).filter((token) => token === 'cooldown-fingerprint')).toHaveLength(2);
  });

  it('软门禁 typing/occupied 与槽忙暂缓出队，解除后按队列优先级继续', () => {
    const now = 300_000;
    const responder = createObservationResponder();
    expect(responder.consider(
      scene({ at: now, salience: 'high', fingerprint: 'obs:soft1' }),
      now,
      { typing: true },
    )).toBeNull();
    expect(responder.getQueue()).toHaveLength(1);
    expect(auditTokens(responder)).toEqual(expect.arrayContaining(['queued', 'deferred-soft-gate']));

    expect(responder.drain(now + 1, { occupied: true })).toBeNull();
    expect(responder.getQueue()).toHaveLength(1);

    const surfaced = responder.drain(now + 2, {});
    expect(surfaced?.scene.fingerprint).toBe('obs:soft1');
    responder.releaseSlot();

    // 槽忙（观察自身旧展示占用）：high 暂缓，不覆盖
    expect(responder.consider(
      scene({ at: now + 3, salience: 'high', fingerprint: 'obs:soft2' }),
      now + 3,
      { slotBusy: true },
    )).toBeNull();
    expect(responder.getQueue()).toHaveLength(1);
    expect(auditTokens(responder)).toContain('deferred-slot-busy');

    // 舞台释放槽位且 high 最短间隔已过后 drain 出队
    responder.releaseSlot();
    const afterInterval = now + 2 + OBSERVATION_HIGH_MIN_INTERVAL_MS;
    expect(responder.drain(afterInterval, { slotBusy: false })?.scene.fingerprint).toBe('obs:soft2');
  });

  it('显式 user_once 插队且不占用主动全局窗口；可越过观察自身槽忙，但硬/软门禁仍生效', () => {
    const now = 400_000;
    const responder = createObservationResponder();
    // user_once 可越过观察自身槽忙（替换仅由观察自身占用的旧展示）
    const explicit = responder.consider(
      scene({ at: now + 100, salience: 'low', fingerprint: 'obs:user1' }),
      now + 100,
      { slotBusy: true },
      'user_once',
    );
    expect(explicit).toMatchObject({ priority: 'user_once', trigger: 'user_once' });
    responder.releaseSlot();

    // user_once 不占用主动全局窗口：不同指纹 normal 紧随其后仍可展示
    const normal = responder.consider(
      scene({ at: now + 200, salience: 'normal', fingerprint: 'obs:after' }),
      now + 200,
    );
    expect(normal?.scene.fingerprint).toBe('obs:after');
    responder.releaseSlot();

    // user_once 仍受 typing 软门禁与硬门禁约束
    expect(responder.consider(
      scene({ at: now + 300, salience: 'low', fingerprint: 'obs:user2' }),
      now + 300,
      { typing: true },
      'user_once',
    )).toBeNull();
    expect(responder.getQueue()[0]?.priority).toBe('user_once');
    expect(responder.drain(now + 301, { quiet: true })).toBeNull();
    expect(responder.getQueue()).toHaveLength(0);
    expect(responder.drain(now + 302, {})).toBeNull();
  });

  it('硬门禁清空队列并审计 hard-gate-cleared；门禁解除后不补播旧事件', () => {
    const hardGates: ObservationResponderGates[] = [
      { quiet: true }, { sleeping: true }, { privacy: true }, { meeting: true },
      { fullscreen: true }, { userPaused: true }, { voiceActive: true }, { userInteracting: true },
    ];
    for (const gate of hardGates) {
      expect(resolveObservationHardGate(gate)).not.toBeNull();
      expect(resolveObservationHardGate({})).toBeNull();
      const now = 500_000;
      const responder = createObservationResponder();
      expect(responder.consider(
        scene({ at: now, salience: 'high', fingerprint: 'obs:queued1' }),
        now,
        { typing: true },
      )).toBeNull();
      expect(responder.getQueue()).toHaveLength(1);

      expect(responder.drain(now + 1, gate)).toBeNull();
      expect(responder.getQueue()).toHaveLength(0);
      expect(auditTokens(responder)).toContain('hard-gate-cleared');

      // 门禁解除后队列已空，不补播
      expect(responder.drain(now + 2, {})).toBeNull();
      // 硬门禁期间新到场景不入队
      expect(responder.consider(scene({ at: now + 3, fingerprint: 'obs:new' }), now + 3, gate)).toBeNull();
      expect(responder.getQueue()).toHaveLength(0);
    }
  });

  it('队列事件过期即丢弃并审计 dropped-expired；不补播过期结论', () => {
    const now = 600_000;
    const responder = createObservationResponder();
    expect(responder.consider(
      scene({ at: now, salience: 'high', fingerprint: 'obs:exp1' }),
      now,
      { typing: true },
    )).toBeNull();
    expect(responder.getQueue()).toHaveLength(1);
    expect(responder.drain(now + 120_001, {})).toBeNull();
    expect(responder.getQueue()).toHaveLength(0);
    expect(auditTokens(responder)).toContain('dropped-expired');

    // 入队时已过期直接丢弃
    expect(responder.consider(scene({ at: now, fingerprint: 'obs:exp2' }), now + 120_001)).toBeNull();
    expect(responder.getQueue()).toHaveLength(0);
  });

  it('low 主动场景只静默（调用方写 store），不占队列；clear 重置队列/冷却/审计', () => {
    const now = 700_000;
    const responder = createObservationResponder();
    expect(responder.consider(scene({ at: now, salience: 'low' }), now)).toBeNull();
    expect(responder.getQueue()).toHaveLength(0);
    expect(responder.getAudit()).toHaveLength(0);
    expect(responder.consider(scene({ at: now, sensitive: true }), now)).toBeNull();

    expect(responder.consider(scene({ at: now, fingerprint: 'obs:clear1' }), now)).not.toBeNull();
    responder.releaseSlot();
    expect(responder.consider(scene({ at: now + 1, fingerprint: 'obs:clear2' }), now + 1)).toBeNull();
    responder.clear();
    expect(responder.getQueue()).toHaveLength(0);
    expect(responder.getAudit()).toHaveLength(0);
    expect(responder.consider(scene({ at: now + 2, fingerprint: 'obs:clear1' }), now + 2)).not.toBeNull();
  });

  it('门禁签名稳定区分所有门禁布尔值', () => {
    expect(observationGatesSignature({})).toBe('00000000000');
    expect(observationGatesSignature({ typing: true })).not.toBe(observationGatesSignature({ occupied: true }));
    expect(observationGatesSignature({ slotBusy: true })).toBe('00000000001');
  });

  it('队列审计只保留白名单 token 与时间，不含场景原文/敏感摘要', () => {
    const now = 800_000;
    const responder = createObservationResponder();
    expect(responder.consider(
      scene({ at: now, fingerprint: 'obs:audit1', summary: '用户输入了机密口令' }),
      now,
    )).not.toBeNull();
    responder.releaseSlot();
    expect(responder.consider(
      scene({ at: now + 1, fingerprint: 'obs:audit2', summary: '另一段机密原文' }),
      now + 1,
    )).toBeNull();
    const serialized = JSON.stringify(responder.getAudit());
    expect(serialized).not.toContain('机密');
    expect(serialized).not.toContain('用户输入');
    for (const entry of responder.getAudit()) {
      expect(Number.isInteger(entry.at)).toBe(true);
      expect(entry.token).toMatch(/^[a-z0-9.:-]{1,40}$/);
    }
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
