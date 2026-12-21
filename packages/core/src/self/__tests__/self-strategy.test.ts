import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository } from '@wbfm/database';
import type { DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import { ensureSelfProfile } from '../self-profile';
import {
  computeStrategyOutcome,
  decaySelfStrategies,
  decayedStrategyConfidence,
  nextStrategyConfidence,
  recordStrategyOutcome,
  retireSelfStrategy,
  shouldRetireStrategy,
  updateSelfStrategy,
} from '../self-strategy';
import { applyReflection } from '../reflect';

const KEY = 'vrm:builtin:xuetuan';

describe('v5.8 自学习策略公式', () => {
  it('EMA：成功升、失败降，并夹在 0.05–0.95', () => {
    expect(nextStrategyConfidence(0.5, true)).toBeCloseTo(0.6, 5);
    expect(nextStrategyConfidence(0.5, false)).toBeCloseTo(0.4, 5);
    expect(nextStrategyConfidence(0.94, true)).toBe(0.95);
    expect(nextStrategyConfidence(0.06, false)).toBe(0.05);
  });

  it('周衰减向 0.5 收敛', () => {
    expect(decayedStrategyConfidence(0.9)).toBeCloseTo(0.86, 5);
    expect(decayedStrategyConfidence(0.1)).toBeCloseTo(0.14, 5);
    expect(decayedStrategyConfidence(0.5)).toBe(0.5);
  });

  it('退役阈值：低置信度且试次足够', () => {
    expect(shouldRetireStrategy(0.3, 5)).toBe(true);
    expect(shouldRetireStrategy(0.3, 4)).toBe(false);
    expect(shouldRetireStrategy(0.4, 10)).toBe(false);
  });

  it('单次结果字段：试次/成功数/状态/时间', () => {    const now = new Date('2026-11-28T12:00:00.000Z');
    const fields = computeStrategyOutcome(
      { confidence: 0.3, trials: 4, successes: 2, status: 'active' },
      true,
      now,
    );
    expect(fields.confidence).toBeCloseTo(0.44, 5);
    expect(fields.trials).toBe(5);
    expect(fields.successes).toBe(3);
    expect(fields.status).toBe('active');
    expect(fields.lastOutcomeAt).toBe(now.toISOString());

    const retired = computeStrategyOutcome(
      { confidence: 0.3, trials: 4, successes: 0, status: 'active' },
      false,
      now,
    );
    expect(retired.confidence).toBeCloseTo(0.24, 5);
    expect(retired.status).toBe('retired');
  });
});

describe('v5.8 自学习策略落库', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  it('结果回写：首次自动建策略，连续成功提升置信度', () => {
    const first = recordStrategyOutcome(deps, {
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他专注时我先安静。',
      success: true,
    });
    expect(first.trials).toBe(1);
    expect(first.successes).toBe(1);
    expect(first.confidence).toBeCloseTo(0.6, 5);

    const second = recordStrategyOutcome(deps, {
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他专注时我先安静。',
      success: true,
    });
    expect(second.id).toBe(first.id);
    expect(second.trials).toBe(2);
    expect(second.confidence).toBeGreaterThan(first.confidence);
  });

  it('失败触阈值时退役并写审计', () => {
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'topic',
      key: 'topic:weather',
      statement: '先聊天气。',
      confidence: 0.3,
    });
    repo.strategies.update(
      repo.strategies.findByKey(KEY, 'topic', 'topic:weather')!.id,
      { trials: 4, successes: 0 },
    );
    const retired = recordStrategyOutcome(deps, {
      selfKey: KEY,
      domain: 'topic',
      key: 'topic:weather',
      statement: '先聊天气。',
      success: false,
    });
    expect(retired.status).toBe('retired');
    const actions = repo.events.list(KEY, 20).map((item) => item.action);
    expect(actions).toContain('strategy.update');
    expect(actions).toContain('strategy.retire');
  });

  it('active 超过 60 条时退役最弱一条', () => {
    for (let i = 0; i < 60; i += 1) {
      repo.strategies.upsert({
        selfKey: KEY,
        domain: 'topic',
        key: `topic:${i}`,
        statement: `做法 ${i}`,
        confidence: 0.5 + i * 0.001,
      });
    }
    expect(repo.strategies.countActive(KEY)).toBe(60);
    recordStrategyOutcome(deps, {
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:new',
      statement: '新做法。',
      success: true,
    });
    expect(repo.strategies.countActive(KEY)).toBe(60);
    expect(repo.strategies.findByKey(KEY, 'topic', 'topic:0')!.status).toBe('retired');
  });

  it('周衰减：置信度向 0.5 收敛，低置信度策略退役', () => {
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'tone',
      key: 'tone:soft',
      statement: '说话轻一点。',
      confidence: 0.9,
    });
    repo.strategies.upsert({
      selfKey: KEY,
      domain: 'tone',
      key: 'tone:weak',
      statement: '这条已经不太行。',
      confidence: 0.3,
    });
    repo.strategies.update(repo.strategies.findByKey(KEY, 'tone', 'tone:weak')!.id, {
      trials: 6,
    });
    expect(decaySelfStrategies(deps, KEY)).toBe(2);
    expect(repo.strategies.findByKey(KEY, 'tone', 'tone:soft')!.confidence).toBeCloseTo(0.86, 5);
    expect(repo.strategies.findByKey(KEY, 'tone', 'tone:weak')!.status).toBe('retired');
  });
});

describe('v5.9 策略可解释可编辑', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let repo: ReturnType<typeof createSelfRepository>;
  const NOW = new Date('2026-11-28T12:00:00.000Z');

  beforeEach(() => {
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    repo = createSelfRepository(db);
    ensureSelfProfile(deps, { selfKey: KEY });
  });

  function seed() {
    return repo.strategies.upsert({
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他忙时我先安静。',
    });
  }

  function reflectHint(statement: string) {
    return applyReflection(deps, {
      selfKey: KEY,
      output: {
        summary: '一次反思',
        narrative: '我是雪团。我记得那些晚上。',
        requiresReview: false,
        desires: [],
        desireUpdates: [],
        strategyHints: [{ domain: 'timing', key: 'timing:quiet', statement }],
      },
      watermarkMemoryId: null,
      memoryCount: 0,
      now: NOW,
    })!;
  }

  it('改文案自动锁定并写 editedAt/审计', () => {
    const strategy = seed();
    const updated = updateSelfStrategy(
      deps,
      strategy.id,
      { statement: '他专注时，我就在旁边待着。' },
      { now: NOW },
    )!;
    expect(updated.statement).toBe('他专注时，我就在旁边待着。');
    expect(updated.locked).toBe(true);
    expect(updated.editedAt).toBe(NOW.toISOString());
    expect(repo.events.list(KEY, 5)[0]).toMatchObject({
      action: 'strategy.update',
      actor: 'user',
    });
  });

  it('锁定后反思 hints 不覆盖文案，但行为结果仍能更新置信度', () => {
    const strategy = seed();
    updateSelfStrategy(deps, strategy.id, { statement: '用户版本。' });
    reflectHint('反思版本。');
    expect(repo.strategies.findById(strategy.id)!.statement).toBe('用户版本。');

    const outcome = recordStrategyOutcome(deps, {
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '反思版本。',
      success: true,
    });
    expect(outcome.statement).toBe('用户版本。');
    expect(outcome.confidence).toBeCloseTo(0.6, 5);
  });

  it('解锁后反思可再次覆盖文案', () => {
    const strategy = seed();
    updateSelfStrategy(deps, strategy.id, { statement: '用户版本。' });
    updateSelfStrategy(deps, strategy.id, { locked: false });
    reflectHint('解锁后的反思版本。');
    const current = repo.strategies.findById(strategy.id)!;
    expect(current.statement).toBe('解锁后的反思版本。');
    expect(current.locked).toBe(false);
  });

  it('退役与恢复可逆，置信度不变', () => {
    const strategy = seed();
    const retired = retireSelfStrategy(deps, strategy.id)!;
    expect(retired.status).toBe('retired');
    expect(retired.confidence).toBe(strategy.confidence);
    expect(repo.events.list(KEY, 5)[0]!.action).toBe('strategy.retire');

    const resumed = updateSelfStrategy(deps, strategy.id, { status: 'active' })!;
    expect(resumed.status).toBe('active');
    expect(resumed.confidence).toBe(strategy.confidence);
  });
});
