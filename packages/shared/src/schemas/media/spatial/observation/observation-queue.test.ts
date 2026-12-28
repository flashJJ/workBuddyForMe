import { describe, expect, it } from 'vitest';
import type { ObservationSceneSummary } from './contracts';
import {
  OBSERVATION_HIGH_MIN_INTERVAL_MS,
  OBSERVATION_QUEUE_AUDIT_TOKENS,
  OBSERVATION_QUEUE_MAX,
  OBSERVATION_SCENE_TTL_MS,
  enqueueObservationScene,
  isObservationAuditToken,
  isObservationQueueExpired,
  observationQueueExpiresAt,
  resolveObservationQueuePriority,
  sortObservationQueue,
  type QueuedObservation,
} from '../observation-scene';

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

function queued(overrides: Partial<QueuedObservation> = {}): QueuedObservation {
  const baseScene = overrides.scene ?? scene();
  return {
    id: '1',
    scene: baseScene,
    priority: 'normal',
    trigger: 'scheduled',
    enqueuedAt: 10_000,
    expiresAt: observationQueueExpiresAt(baseScene),
    ...overrides,
  };
}

describe('v7.68 observation queue contract（M0 冻结）', () => {
  it('冻结队列上限、high 最短间隔、优先级与审计 token 白名单', () => {
    expect(OBSERVATION_QUEUE_MAX).toBe(8);
    expect(OBSERVATION_HIGH_MIN_INTERVAL_MS).toBe(30_000);
    expect(OBSERVATION_QUEUE_AUDIT_TOKENS).toEqual([
      'queued', 'deferred-soft-gate', 'deferred-slot-busy', 'deferred-cooldown-global',
      'dropped-expired', 'dropped-lower-priority', 'cooldown-fingerprint', 'hard-gate-cleared',
      'surfaced-high', 'surfaced-normal', 'surfaced-user-once',
    ]);
    for (const token of OBSERVATION_QUEUE_AUDIT_TOKENS) {
      expect(isObservationAuditToken(token)).toBe(true);
      expect(token.length).toBeLessThanOrEqual(40);
    }
  });

  it('优先级映射：user_once > high > normal；low/敏感不入队；过期按 scene.at + TTL', () => {
    expect(resolveObservationQueuePriority(scene({ salience: 'low' }), 'user_once')).toBe('user_once');
    expect(resolveObservationQueuePriority(scene({ salience: 'high' }), 'scheduled')).toBe('high');
    expect(resolveObservationQueuePriority(scene({ salience: 'normal' }), 'scheduled')).toBe('normal');
    expect(resolveObservationQueuePriority(scene({ salience: 'low' }), 'scheduled')).toBeNull();
    expect(resolveObservationQueuePriority(scene({ sensitive: true }), 'user_once')).toBeNull();
    expect(observationQueueExpiresAt(scene({ at: 5_000 }))).toBe(5_000 + OBSERVATION_SCENE_TTL_MS);
    const item = queued();
    expect(isObservationQueueExpired(item, item.expiresAt)).toBe(false);
    expect(isObservationQueueExpired(item, item.expiresAt + 1)).toBe(true);
  });

  it('排序：user_once 最前，其后 high > normal；同级按入队先后 FIFO', () => {
    const sorted = sortObservationQueue([
      queued({ id: 'n1', priority: 'normal', enqueuedAt: 1 }),
      queued({ id: 'h2', priority: 'high', enqueuedAt: 3 }),
      queued({ id: 'n2', priority: 'normal', enqueuedAt: 2 }),
      queued({ id: 'u1', priority: 'user_once', enqueuedAt: 9 }),
      queued({ id: 'h1', priority: 'high', enqueuedAt: 1 }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['u1', 'h1', 'h2', 'n1', 'n2']);
  });

  it('低重要度/敏感不入队；已过期事件入队即丢弃并审计', () => {
    const low = enqueueObservationScene([], {
      scene: scene({ salience: 'low' }), trigger: 'scheduled', now: 10_000, id: '1',
    });
    expect(low.queued).toBe(false);
    expect(low.queue).toHaveLength(0);
    expect(low.audit).toEqual([]);
    const sensitive = enqueueObservationScene([], {
      scene: scene({ sensitive: true, salience: 'high' }), trigger: 'user_once', now: 10_000, id: '2',
    });
    expect(sensitive.queued).toBe(false);
    const expired = enqueueObservationScene([], {
      scene: scene({ at: 1 }), trigger: 'scheduled', now: 1 + OBSERVATION_SCENE_TTL_MS + 1, id: '3',
    });
    expect(expired.queued).toBe(false);
    expect(expired.queue).toHaveLength(0);
    expect(expired.audit).toEqual(['dropped-expired']);
  });

  it('入队排序与同指纹去重：更高优先级替换；同级更晚刷新场景；更早/更低优先级保留原条', () => {
    let result = enqueueObservationScene([], {
      scene: scene({ salience: 'normal', fingerprint: 'obs:fp1', at: 10_000 }),
      trigger: 'scheduled', now: 10_000, id: 'n1',
    });
    expect(result.queued).toBe(true);
    expect(result.audit).toEqual(['queued']);
    expect(result.queue.map((item) => item.priority)).toEqual(['normal']);

    // 更早的同级场景不刷新
    result = enqueueObservationScene(result.queue, {
      scene: scene({ salience: 'normal', fingerprint: 'obs:fp1', at: 9_000 }),
      trigger: 'scheduled', now: 10_001, id: 'n2',
    });
    expect(result.queued).toBe(false);
    expect(result.queue[0]?.id).toBe('n1');

    // 同级更晚场景刷新场景与过期时间，保留原入队位置
    result = enqueueObservationScene(result.queue, {
      scene: scene({ salience: 'normal', fingerprint: 'obs:fp1', at: 11_000, summary: '新的摘要' }),
      trigger: 'scheduled', now: 11_000, id: 'n3',
    });
    expect(result.queued).toBe(true);
    expect(result.queue[0]?.id).toBe('n1');
    expect(result.queue[0]?.scene.at).toBe(11_000);
    expect(result.queue[0]?.scene.summary).toBe('新的摘要');

    // 更高优先级替换原条
    result = enqueueObservationScene(result.queue, {
      scene: scene({ salience: 'high', fingerprint: 'obs:fp1', at: 12_000 }),
      trigger: 'scheduled', now: 12_000, id: 'h1',
    });
    expect(result.queued).toBe(true);
    expect(result.queue).toHaveLength(1);
    expect(result.queue[0]?.priority).toBe('high');
    expect(result.queue[0]?.id).toBe('h1');

    // 更低优先级保留原条
    result = enqueueObservationScene(result.queue, {
      scene: scene({ salience: 'normal', fingerprint: 'obs:fp1', at: 13_000 }),
      trigger: 'scheduled', now: 13_000, id: 'n4',
    });
    expect(result.queued).toBe(false);
    expect(result.queue[0]?.priority).toBe('high');

    // 新指纹按优先级插到 normal 前
    result = enqueueObservationScene(result.queue, {
      scene: scene({ salience: 'normal', fingerprint: 'obs:fp2', at: 12_000 }),
      trigger: 'scheduled', now: 12_001, id: 'n5',
    });
    expect(result.queue.map((item) => item.id)).toEqual(['h1', 'n5']);
  });

  it('队列上限 8：满时丢弃最低优先级最旧项并审计；新低优先级事件自身被丢弃', () => {
    let queue: QueuedObservation[] = [];
    for (let index = 0; index < OBSERVATION_QUEUE_MAX; index += 1) {
      queue = enqueueObservationScene(queue, {
        scene: scene({ salience: 'high', fingerprint: `obs:high${index}`, at: 10_000 + index }),
        trigger: 'scheduled', now: 10_000 + index, id: `h${index}`,
      }).queue;
    }
    expect(queue).toHaveLength(OBSERVATION_QUEUE_MAX);

    // user_once 进入时丢弃最旧的 high，保留 user_once
    const withUserOnce = enqueueObservationScene(queue, {
      scene: scene({ salience: 'low', fingerprint: 'obs:user', at: 10_100 }),
      trigger: 'user_once', now: 10_100, id: 'u1',
    });
    expect(withUserOnce.queued).toBe(true);
    expect(withUserOnce.audit).toEqual(['queued', 'dropped-lower-priority']);
    expect(withUserOnce.queue).toHaveLength(OBSERVATION_QUEUE_MAX);
    expect(withUserOnce.queue[0]?.id).toBe('u1');
    expect(withUserOnce.queue.some((item) => item.id === 'h0')).toBe(false);

    // 全是 high 时，新 normal 自身被丢弃
    const rejected = enqueueObservationScene(queue, {
      scene: scene({ salience: 'normal', fingerprint: 'obs:normal', at: 10_200 }),
      trigger: 'scheduled', now: 10_200, id: 'n1',
    });
    expect(rejected.queued).toBe(false);
    expect(rejected.audit).toEqual(['dropped-lower-priority']);
    expect(rejected.queue).toHaveLength(OBSERVATION_QUEUE_MAX);
    expect(rejected.queue.some((item) => item.id === 'n1')).toBe(false);
  });
});
