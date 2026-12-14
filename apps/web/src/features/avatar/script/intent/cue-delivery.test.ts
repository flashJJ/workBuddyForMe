import { describe, expect, it } from 'vitest';
import { CueDeliveryLog, summarizeCueDecisions, type CueDecisionLike } from './cue-delivery';

const accepted = (): CueDecisionLike => ({ accepted: true });
const conflict = (): CueDecisionLike => ({
  accepted: false, entry: { kind: 'conflict', reason: 'resource-owned' },
});
const degraded = (): CueDecisionLike => ({
  accepted: false, entry: { kind: 'degraded', reason: 'actor:ghost' },
});

describe('summarizeCueDecisions', () => {
  it('区分 accepted / rejected / conflict / degraded', () => {
    expect(summarizeCueDecisions([accepted()])).toEqual({ status: 'accepted' });
    expect(summarizeCueDecisions([{ accepted: false }])).toEqual({ status: 'rejected' });
    expect(summarizeCueDecisions([conflict()])).toEqual({
      status: 'conflict', reason: 'resource-owned',
    });
    expect(summarizeCueDecisions([degraded()])).toEqual({
      status: 'degraded', reason: 'actor:ghost',
    });
    expect(summarizeCueDecisions([])).toEqual({ status: 'rejected' });
  });

  it('部分通道接受为 partial；writer 异常优先标 failed', () => {
    expect(summarizeCueDecisions([accepted(), conflict()])).toEqual({
      status: 'partial', reason: 'resource-owned',
    });
    expect(summarizeCueDecisions([
      accepted(),
      { accepted: true, writerError: 'TypeError' },
    ])).toEqual({ status: 'failed', reason: 'TypeError' });
  });
});

describe('CueDeliveryLog', () => {
  it('快照复制 channels，最多保留 128 条，clear 可清空', () => {
    const log = new CueDeliveryLog();
    const trace = {
      intentId: 'intent-0', sceneId: 'scene', kind: 'expression', channels: ['face'],
      status: 'accepted' as const, at: 1,
    };
    log.push(trace);
    const snapshot = log.snapshot();
    (snapshot[0]!.channels as string[]).push('subtitle');
    expect(log.snapshot()[0]?.channels).toEqual(['face']);

    for (let index = 1; index <= 128; index += 1) {
      log.push({ ...trace, intentId: `intent-${index}` });
    }
    expect(log.snapshot()).toHaveLength(128);
    expect(log.snapshot()[0]?.intentId).toBe('intent-1');
    expect(log.snapshot().at(-1)?.intentId).toBe('intent-128');
    log.clear();
    expect(log.snapshot()).toEqual([]);
  });
});
