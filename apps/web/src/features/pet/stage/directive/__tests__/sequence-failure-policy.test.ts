import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  petPerformanceCommandSchema,
  type PetSequenceDirective,
} from '@wbfm/shared/schemas';
import { sequenceFailureDecision, startPetSequence } from '../sequence';

function sequence(input: unknown): PetSequenceDirective {
  return petPerformanceCommandSchema.parse(input) as PetSequenceDirective;
}

const TWO_STEPS = {
  kind: 'sequence',
  items: [
    { atMs: 0, directive: { kind: 'say', text: '一' } },
    { atMs: 1_000, directive: { kind: 'say', text: '二' } },
  ],
} as const;

afterEach(() => {
  vi.useRealTimers();
});

describe('U2-2 sequence 子失败降级策略', () => {
  it('只降级步骤级能力失败；默认、aborted 与门控/传输原因仍中止', () => {
    const unsupported = { ok: false as const, reason: 'unsupported_avatar' as const, detail: 'no' };
    expect(sequenceFailureDecision(unsupported)).toBe('abort');
    expect(sequenceFailureDecision(unsupported, 'degrade')).toBe('degrade');
    expect(sequenceFailureDecision({
      ok: false, reason: 'unknown_capability', detail: 'missing',
    }, 'degrade')).toBe('degrade');
    expect(sequenceFailureDecision({
      ...unsupported, status: 'aborted',
    }, 'degrade')).toBe('abort');
    for (const reason of [
      'cancelled', 'quiet', 'sleeping', 'dnd', 'busy', 'channel_offline', 'budget_exceeded',
    ] as const) {
      expect(sequenceFailureDecision({ ok: false, reason, detail: 'x' }, 'degrade')).toBe('abort');
    }
  });

  it('跳过单步能力失败并继续后续步骤，回执带降级清单', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const steps: string[] = [];
    const handle = startPetSequence(sequence({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'say', text: '失败步' } },
        { atMs: 1, directive: { kind: 'lighting', preset: 'warm' } },
        { atMs: 2_000, directive: { kind: 'say', text: '后续步' } },
      ],
      totalMs: 4_000,
    }), {
      failurePolicy: 'degrade',
      execute: async (action) => {
        calls.push(action.kind);
        if (action.kind === 'say' && action.text === '失败步') {
          return { ok: false, reason: 'unsupported_avatar', detail: '播不了' };
        }
        return { ok: true };
      },
      onStep: (event) => { steps.push(`${event.index}:${event.status}:${event.reason ?? ''}`); },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(handle.done).resolves.toEqual({
      ok: true,
      degraded: [{ index: 0, kind: 'say', reason: 'unsupported_avatar' }],
    });
    expect(calls).toEqual(['say', 'lighting', 'say']);
    expect(steps).toContain('0:failed:unsupported_avatar');
    expect(steps).toContain('2:completed:');
  });

  it('全部步骤都失败仍回首个失败原因，不伪装 completed', async () => {
    vi.useFakeTimers();
    const handle = startPetSequence(sequence({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'say', text: '一' } },
        { atMs: 10, directive: { kind: 'lighting', preset: 'warm' } },
      ],
      totalMs: 100,
    }), {
      failurePolicy: 'degrade',
      execute: async () => ({ ok: false, reason: 'unsupported_avatar', detail: '都不行' }),
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(handle.done).resolves.toMatchObject({
      ok: false,
      reason: 'unsupported_avatar',
      detail: '都不行',
      degraded: [
        { index: 0, kind: 'say', reason: 'unsupported_avatar' },
        { index: 1, kind: 'lighting', reason: 'unsupported_avatar' },
      ],
    });
  });

  it('不吞 dnd/quiet 等终态失败，仍立即中止并跳过后续', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      failurePolicy: 'degrade',
      execute: async (action) => {
        calls.push(action.kind);
        return { ok: false, reason: 'dnd', detail: '勿扰时段' };
      },
    });
    await expect(handle.done).resolves.toMatchObject({ ok: false, reason: 'dnd' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual(['say']);
  });
});
