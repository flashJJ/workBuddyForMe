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

  it('并发步骤失败时取消在途兄弟，父结果仍先按旧时序回执且保留首因', async () => {
    let failFirst!: () => void;
    let releaseSibling!: () => void;
    let siblingSignal: AbortSignal | undefined;
    const stepStatuses: string[] = [];
    const first = new Promise<{ ok: false; reason: 'unsupported_avatar'; detail: string }>((resolve) => {
      failFirst = () => resolve({ ok: false, reason: 'unsupported_avatar', detail: '播不了' });
    });
    const handle = startPetSequence(sequence({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'say', text: '先失败' } },
        { atMs: 1, directive: { kind: 'say', text: '在途兄弟' } },
      ],
      totalMs: 5_000,
    }), {
      execute: (action, signal) => {
        if (action.kind === 'say' && action.text === '先失败') return first;
        siblingSignal = signal;
        return new Promise<{ ok: false; reason: 'unsupported_avatar'; detail: string }>((resolve) => {
          releaseSibling = () => resolve({
            ok: false, reason: 'unsupported_avatar', detail: '已取消的道具晚返回 false',
          });
        });
      },
      onStep: (event) => stepStatuses.push(`${event.index}:${event.status}`),
    });

    await vi.waitFor(() => expect(siblingSignal).toBeDefined());
    failFirst();
    await vi.waitFor(() => expect(siblingSignal?.aborted).toBe(true));
    await expect(handle.done).resolves.toMatchObject({
      ok: false, reason: 'unsupported_avatar',
    });
    releaseSibling();
    await vi.waitFor(() => expect(stepStatuses).toContain('1:aborted'));
    expect(stepStatuses).not.toContain('1:failed');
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

  it('步骤轨迹保留 index/atMs/kind；未启动步骤 skipped，在途退出后才 aborted', async () => {
    let release!: (outcome: { ok: true }) => void;
    const inFlight = new Promise<{ ok: true }>((resolve) => { release = resolve; });
    const steps: Array<{ index: number; atMs: number; kind: string; status: string; reason?: string }> = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      execute: () => inFlight,
      now: () => 1_234,
      onStep: (event) => { steps.push(event); },
    });
    expect(steps).toEqual([
      { index: 0, atMs: 0, kind: 'say', status: 'started', at: 1_234 },
    ]);

    handle.abort('dnd', '勿扰时段');
    expect(steps.map(({ index, status, reason }) => ({ index, status, reason }))).toEqual([
      { index: 0, status: 'started', reason: undefined },
      { index: 1, status: 'skipped', reason: 'dnd' },
    ]);
    release({ ok: true });
    await expect(handle.done).resolves.toMatchObject({ status: 'aborted', reason: 'dnd' });
    expect(steps.filter((step) => step.index === 0).at(-1)?.status).toBe('aborted');
    expect(steps.filter((step) => step.index === 1)).toHaveLength(1);
  });

  it('intentForStep 为每次轨迹提供稳定关联；未提供时不增加字段', async () => {
    const onStep = vi.fn();
    const handle = startPetSequence(sequence({
      kind: 'sequence',
      totalMs: 100,
      items: [
        { atMs: 0, directive: { kind: 'say', text: '你好' } },
        { atMs: 10, directive: { kind: 'lighting', preset: 'warm' } },
      ],
    }), {
      execute: async () => ({ ok: true }),
      onStep,
      intentForStep: (index) => ({
        intentId: `root:step:${index}`,
        channels: index === 0 ? ['subtitle'] : ['lighting'],
      }),
    });
    await handle.done;
    const events = onStep.mock.calls.map(([event]) => event);
    expect(events.filter((event) => event.index === 0).map((event) => event.intent?.intentId)).toEqual([
      'root:step:0', 'root:step:0',
    ]);
    expect(events.find((event) => event.index === 1)?.intent).toEqual({
      intentId: 'root:step:1', channels: ['lighting'],
    });
  });

  it('失败步骤和后续 skipped 共用失败原因', async () => {
    const steps: string[] = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      execute: async () => ({ ok: false, reason: 'unsupported_avatar', detail: 'no' }),
      onStep: (event) => { steps.push(`${event.index}:${event.status}:${event.reason ?? ''}`); },
    });
    await expect(handle.done).resolves.toMatchObject({ ok: false });
    expect(steps).toEqual([
      '0:started:',
      '0:failed:unsupported_avatar',
      '1:skipped:unsupported_avatar',
    ]);
  });

  it('执行器返回 aborted 时步骤与后续节点均为中止，而不是 failed', async () => {
    const steps: string[] = [];
    const handle = startPetSequence(sequence(TWO_STEPS), {
      execute: async () => ({ ok: false, reason: 'cancelled', detail: '接管', status: 'aborted' }),
      onStep: (event) => { steps.push(`${event.index}:${event.status}:${event.reason ?? ''}`); },
    });
    await expect(handle.done).resolves.toMatchObject({ status: 'aborted', reason: 'cancelled' });
    expect(steps).toEqual([
      '0:started:', '0:aborted:cancelled', '1:skipped:cancelled',
    ]);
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
