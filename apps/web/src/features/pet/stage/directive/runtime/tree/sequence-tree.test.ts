import { describe, expect, it, vi } from 'vitest';
import {
  petPerformanceCommandSchema,
  type PetSequenceDirective,
} from '@wbfm/shared/schemas';
import { startPetSequence, type PetSequenceStepEvent } from '../../sequence';
import type { PetDirectiveOutcome } from '../../execute';
import { DirectiveActivityTree } from './activity-tree';

function parse(input: unknown): PetSequenceDirective {
  return petPerformanceCommandSchema.parse(input) as PetSequenceDirective;
}

const TWO_CONCURRENT = parse({
  kind: 'sequence',
  items: [
    { atMs: 0, directive: { kind: 'say', text: '一' } },
    { atMs: 1, directive: { kind: 'say', text: '二' } },
    { atMs: 1_000, directive: { kind: 'say', text: '未启动' } },
  ],
  totalMs: 5_000,
});

describe('A1 sequence child activity wiring', () => {
  it('两个并发步骤各有 child signal；父取消全部传播，未启动项仍 skipped，全部退出后才 idle', async () => {
    const signals: AbortSignal[] = [];
    const releases: Array<() => void> = [];
    const steps: Array<{ index: number; status: string; reason?: string }> = [];
    const onTraceIdle = vi.fn();
    const tree = new DirectiveActivityTree({
      parentActivityId: 'parent-activity', requestId: 'root', generation: 7,
    });
    const handle = startPetSequence(TWO_CONCURRENT, {
      activityTree: tree,
      execute: (_action, signal) => {
        expect(signal).toBeDefined();
        signals.push(signal!);
        return new Promise((resolve) => {
          releases.push(() => resolve({ ok: true }));
        });
      },
      onStep: (event) => {
        if (event.status !== 'started') {
          steps.push({ index: event.index, status: event.status, reason: event.reason });
        }
      },
      onTraceIdle,
    });

    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(tree.openCount).toBe(2);
    expect(tree.snapshot().map((item) => item.activityId)).toEqual([
      'parent-activity:step:0', 'parent-activity:step:1',
    ]);

    handle.abort('cancelled', '停止');
    handle.abort('quiet', '重复取消不得改原因');
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(signals.map((signal) => signal.reason)).toEqual(['cancelled', 'cancelled']);
    expect(steps).toEqual([{ index: 2, status: 'skipped', reason: 'cancelled' }]);

    releases[0]!();
    await Promise.resolve();
    await Promise.resolve();
    expect(tree.openCount).toBe(1);
    expect(onTraceIdle).not.toHaveBeenCalled();

    releases[1]!();
    await handle.done;
    await vi.waitFor(() => expect(onTraceIdle).toHaveBeenCalledTimes(1));
    expect(tree.openCount).toBe(0);
    expect(steps).toEqual(expect.arrayContaining([
      { index: 0, status: 'aborted', reason: 'cancelled' },
      { index: 1, status: 'aborted', reason: 'cancelled' },
      { index: 2, status: 'skipped', reason: 'cancelled' },
    ]));
    expect(steps.filter((step) => step.index === 2)).toHaveLength(1);
  });

  it('先完成的 child 不被取消改写，晚退出的 child 结算后才 idle', async () => {
    let releaseLate!: () => void;
    const onTraceIdle = vi.fn();
    const tree = new DirectiveActivityTree({
      parentActivityId: 'parent', requestId: 'root', generation: 1,
    });
    const handle = startPetSequence(parse({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'say', text: '先完成' } },
        { atMs: 1, directive: { kind: 'say', text: '晚退出' } },
      ],
      totalMs: 5_000,
    }), {
      activityTree: tree,
      execute: (action, signal) => {
        if (action.kind === 'say' && action.text === '先完成') {
          return Promise.resolve({ ok: true as const });
        }
        return new Promise((resolve) => {
          releaseLate = () => resolve({ ok: true as const });
          signal?.addEventListener('abort', () => { /* 模拟仍需清理的异步退出 */ });
        });
      },
      onTraceIdle,
    });

    await vi.waitFor(() => expect(tree.openCount).toBe(1));
    await vi.waitFor(() => expect(releaseLate).toBeTypeOf('function'));
    const completed = tree.snapshot().find((item) => item.index === 0);
    const late = tree.registerStarted(1);
    expect(completed).toMatchObject({ status: 'settled', abortRequested: false });

    handle.abort('dnd', '勿扰时段');
    expect(late.signal.aborted).toBe(true);
    expect(tree.openCount).toBe(1);
    expect(onTraceIdle).not.toHaveBeenCalled();
    releaseLate();
    await handle.done;
    await vi.waitFor(() => expect(onTraceIdle).toHaveBeenCalledTimes(1));
    expect(tree.snapshot().find((item) => item.index === 0)).toMatchObject({
      status: 'settled', abortRequested: false,
    });
  });

  it('旧 sequence 的迟到回调不能结算同 index 的新代际 child', async () => {
    let releaseOld!: () => void;
    const tree = new DirectiveActivityTree({
      parentActivityId: 'parent', requestId: 'root', generation: 1,
    });
    const handle = startPetSequence(parse({
      kind: 'sequence',
      items: [{ atMs: 0, directive: { kind: 'say', text: '旧尝试' } }],
      totalMs: 5_000,
    }), {
      activityTree: tree,
      execute: () => new Promise((resolve) => {
        releaseOld = () => resolve({ ok: true });
      }),
    });
    await vi.waitFor(() => expect(releaseOld).toBeTypeOf('function'));

    handle.abort('cancelled', '旧尝试取消');
    expect(tree.beginGeneration()).toBe(2);
    const current = tree.registerStarted(0);
    releaseOld();
    await expect(handle.done).resolves.toMatchObject({ status: 'aborted' });
    await Promise.resolve();

    expect(tree.openCount).toBe(1);
    expect(tree.snapshot()).toEqual([expect.objectContaining({
      index: 0, generation: 2, status: 'started',
    })]);
    expect(current.signal.aborted).toBe(false);
    expect(tree.markSettled(current)).toBe(true);
    expect(tree.openCount).toBe(0);
  });

  it('started 与 completed/failed/aborted/skipped 共用 index 的稳定 ID，skipped 不注册', async () => {
    const events: PetSequenceStepEvent[] = [];
    const releases: Array<(outcome: PetDirectiveOutcome) => void> = [];
    const tree = new DirectiveActivityTree({
      parentActivityId: 'parent', requestId: 'root', generation: 4,
    });
    const handle = startPetSequence(parse({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'say', text: '完成' } },
        { atMs: 1, directive: { kind: 'say', text: '失败' } },
        { atMs: 2, directive: { kind: 'say', text: '中止' } },
        { atMs: 1_000, directive: { kind: 'say', text: '未启动' } },
      ],
      totalMs: 5_000,
    }), {
      activityTree: tree,
      execute: () => new Promise((resolve) => { releases.push(resolve); }),
      onStep: (event) => { events.push(event); },
    });
    await vi.waitFor(() => expect(releases).toHaveLength(3));

    releases[0]!({ ok: true });
    await vi.waitFor(() => expect(events.some((event) => (
      event.index === 0 && event.status === 'completed'
    ))).toBe(true));
    releases[1]!({ ok: false, reason: 'unsupported_avatar', detail: '失败' });
    await vi.waitFor(() => expect(events.some((event) => (
      event.index === 3 && event.status === 'skipped'
    ))).toBe(true));
    releases[2]!({
      ok: false, reason: 'unsupported_avatar', detail: '迟到退出', status: 'aborted',
    });
    await vi.waitFor(() => expect(events.some((event) => (
      event.index === 2 && event.status === 'aborted'
    ))).toBe(true));
    await handle.done;

    const expectedStatuses: Record<number, string[]> = {
      0: ['started', 'completed'],
      1: ['started', 'failed'],
      2: ['started', 'aborted'],
      3: ['skipped'],
    };
    for (const [rawIndex, statuses] of Object.entries(expectedStatuses)) {
      const index = Number(rawIndex);
      const stepEvents = events.filter((event) => event.index === index);
      expect(stepEvents.map((event) => event.status)).toEqual(statuses);
      for (const event of stepEvents) {
        expect(event.activityId).toBe(`parent:step:${index}`);
      }
    }
    expect(tree.snapshot().map((child) => child.index)).toEqual([0, 1, 2]);
    expect(tree.activityIdFor(3)).toBe('parent:step:3');
    expect(tree.snapshot().every((child) => child.status === 'settled')).toBe(true);
  });

  it('无 activityTree 时所有事件都不增加 activityId，保持旧字段形状', async () => {
    const onStep = vi.fn();
    const handle = startPetSequence(parse({
      kind: 'sequence',
      items: [{ atMs: 0, directive: { kind: 'say', text: '旧链路' } }],
      totalMs: 5_000,
    }), {
      execute: async () => ({ ok: true as const }),
      now: () => 1_234,
      onStep,
    });
    await vi.waitFor(() => expect(onStep).toHaveBeenCalledTimes(2));
    handle.abort('cancelled', '结束测试');
    await handle.done;

    const events = onStep.mock.calls.map(([event]) => event);
    expect(events).toEqual([
      { index: 0, atMs: 0, kind: 'say', status: 'started', at: 1_234 },
      { index: 0, atMs: 0, kind: 'say', status: 'completed', at: 1_234 },
    ]);
    expect(events.every((event) => !Object.hasOwn(event, 'activityId'))).toBe(true);
  });
});
