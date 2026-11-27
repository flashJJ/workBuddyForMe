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
  shouldRetireStrategy,
} from '../self-strategy';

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

  it('单次结果字段：试次/成功数/状态/时间', () => {
    const now = new Date('2026-11-28T12:00:00.000Z');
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

  it('active 超过 12 条时退役最弱一条', () => {
    for (let i = 0; i < 12; i += 1) {
      repo.strategies.upsert({
        selfKey: KEY,
        domain: 'topic',
        key: `topic:${i}`,
        statement: `做法 ${i}`,
        confidence: 0.5 + i * 0.01,
      });
    }
    expect(repo.strategies.countActive(KEY)).toBe(12);
    recordStrategyOutcome(deps, {
      selfKey: KEY,
      domain: 'timing',
      key: 'timing:new',
      statement: '新做法。',
      success: true,
    });
    expect(repo.strategies.countActive(KEY)).toBe(12);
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
