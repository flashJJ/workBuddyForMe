import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  petPerformanceCommandSchema,
  type PetSequenceDirective,
} from '@wbfm/shared/schemas';
import { startPetSequence, sequenceTotalMs } from './sequence';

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

describe('v6.3 M2：sequence 时间轴', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('按 atMs 依次执行，到末尾才完成', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      execute: async (action) => {
        calls.push(action.kind);
        return { ok: true };
      },
    });
    expect(calls).toEqual(['say']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toEqual(['say', 'say']);
    // 末步 1000 + say '二' 估算 1000 → 总长 2000
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(handle.done).resolves.toEqual({ ok: true });
  });

  it('单步失败立即结束并清理后续定时器', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      execute: async () => {
        calls.push('run');
        return { ok: false, reason: 'unsupported_avatar', detail: '播不了' };
      },
    });
    await expect(handle.done).resolves.toMatchObject({
      ok: false,
      reason: 'unsupported_avatar',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual(['run']);
  });

  it('abort 回 aborted 并停止执行', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      execute: async () => {
        calls.push('run');
        return { ok: true };
      },
    });
    handle.abort('quiet', '安静模式开启');
    await expect(handle.done).resolves.toMatchObject({
      ok: false,
      status: 'aborted',
      reason: 'quiet',
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual(['run']);
  });

  it('abort 等待在途动作退出，完成定时器不会把取消改写成 completed', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const inFlight = new Promise<{ ok: true }>((resolve) => {
      release = () => resolve({ ok: true });
    });
    const execute = vi.fn(() => inFlight);
    const handle = startPetSequence(sequence({
      kind: 'sequence',
      items: [{ atMs: 0, directive: { kind: 'say', text: '等待' } }],
      totalMs: 1_000,
    }), { execute });

    handle.abort('cancelled', '停止');
    let settled = false;
    void handle.done.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(settled).toBe(false);

    release();
    await expect(handle.done).resolves.toMatchObject({
      ok: false, status: 'aborted', reason: 'cancelled',
    });
  });

  it('总时长取显式 totalMs 与末步估算的较大值', () => {
    expect(
      sequenceTotalMs(
        sequence({
          kind: 'sequence',
          items: [{ atMs: 0, directive: { kind: 'lighting', preset: 'warm' } }],
          totalMs: 4_000,
        }),
      ),
    ).toBe(4_000);
    expect(
      sequenceTotalMs(
        sequence({
          kind: 'sequence',
          items: [{ atMs: 2_000, directive: { kind: 'say', text: '收尾' } }],
          totalMs: 2_500,
        }),
      ),
    ).toBe(3_000);
  });
});
