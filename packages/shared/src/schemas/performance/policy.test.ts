import { describe, expect, it } from 'vitest';
import type { CancelRequest, PerformanceIntent } from './intent';
import { cancelMatchesIntent, evaluateIntent } from './policy';

function intent(patch: Partial<PerformanceIntent> = {}): PerformanceIntent {
  return {
    intentId: 'i1', source: 'script', actorId: 'a1', kind: 'motion', payload: {},
    channels: ['body'], priority: 15, interruptPolicy: 'preempt', generation: 2,
    createdAt: 1000, ...patch,
  };
}

describe('evaluateIntent', () => {
  it('不同通道可并行，同通道 reject/queue 被拒绝', () => {
    const current = intent();
    expect(evaluateIntent({ candidate: intent({ channels: ['subtitle'] }), current, now: 1100 }).conflict).toBe(false);
    expect(evaluateIntent({
      candidate: intent({ intentId: 'i2', interruptPolicy: 'reject' }), current, now: 1100,
    })).toEqual({ conflict: true, reason: 'channel-busy' });
    expect(evaluateIntent({
      candidate: intent({ intentId: 'i2', interruptPolicy: 'queue' }), current, now: 1100,
    })).toEqual({ conflict: true, reason: 'channel-busy' });
  });

  it('preempt 只允许同/高优先级；parallel 可同通道共存；同 intent 重试放行', () => {
    const current = intent();
    expect(evaluateIntent({ candidate: intent({ intentId: 'i2' }), current, now: 1100 }).conflict).toBe(false);
    expect(evaluateIntent({
      candidate: intent({ intentId: 'i2', priority: 5 }), current, now: 1100,
    })).toEqual({ conflict: true, reason: 'channel-busy' });
    expect(evaluateIntent({
      candidate: intent({ intentId: 'i2', priority: 5, interruptPolicy: 'parallel' }), current, now: 1100,
    }).conflict).toBe(false);
    expect(evaluateIntent({ candidate: intent(), current, now: 1100 }).conflict).toBe(false);
  });

  it('过期和旧 generation 优先拒绝', () => {
    expect(evaluateIntent({
      candidate: intent({ ttlMs: 100 }), current: null, now: 1101,
    })).toEqual({ conflict: true, reason: 'expired' });
    expect(evaluateIntent({
      candidate: intent({ intentId: 'old', generation: 1 }), current: intent(), now: 1100,
    })).toEqual({ conflict: true, reason: 'stale-generation' });
    expect(evaluateIntent({
      candidate: intent({ intentId: 'i1', generation: 1 }), current: intent(), now: 1100,
    })).toEqual({ conflict: true, reason: 'stale-generation' });
  });
});

describe('cancelMatchesIntent', () => {
  const base = intent({
    intentId: 'i1', activityId: 'act1', runId: 'run1', sceneId: 'scene1', generation: 4,
  });
  const cases: Array<[CancelRequest['scope'], string, boolean]> = [
    ['intent', 'i1', true], ['activity', 'act1', true], ['run', 'run1', true],
    ['scene', 'scene1', true], ['actor', 'a1', true], ['session', 'any', true],
    ['run', 'other', false], ['activity', 'i1', false],
  ];
  it.each(cases)('%s/%s => %s', (scope, id, expected) => {
    expect(cancelMatchesIntent({ scope, id, reason: 'test' }, base)).toBe(expected);
  });

  it('actor 与 generation 是额外过滤条件，旧取消不能波及新代际', () => {
    expect(cancelMatchesIntent({ scope: 'session', id: 's', actorId: 'a2', reason: 'x' }, base)).toBe(false);
    expect(cancelMatchesIntent({ scope: 'session', id: 's', generation: 3, reason: 'x' }, base)).toBe(false);
    expect(cancelMatchesIntent({ scope: 'session', id: 's', generation: 4, reason: 'x' }, base)).toBe(true);
  });
});
