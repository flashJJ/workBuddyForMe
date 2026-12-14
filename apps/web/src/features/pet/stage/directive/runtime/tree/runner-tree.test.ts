import { describe, expect, it, vi } from 'vitest';
import { runDirectiveActivity } from '../directive-runner';
import { createDirectiveActivity, DirectiveActivityRegistry } from '../pet-directive-registry';
import { cancelActivitySideEffects } from '../cancel-activity';
import type { PetPropPlanBridge } from '../../execute';
import { createPerformanceSessionRuntime } from '@/features/stage/session';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function setup(attachProp: (id: string, on: boolean, signal?: AbortSignal) => Promise<boolean>) {
  const activity = createDirectiveActivity({
    requestId: 'tree-runner', channels: ['prop'], generation: 2, serial: 1,
  });
  const runtime = createPerformanceSessionRuntime({ scope: 'tree-runner-test' });
  const registry = new DirectiveActivityRegistry(runtime);
  registry.register(activity);
  const plan: PetPropPlanBridge = { get: () => [], commit: vi.fn() };
  const controller = {
    attachProp: vi.fn(attachProp),
    syncStageProps: vi.fn(),
  };
  const options = {
    quiet: false, sleeping: false, dnd: false,
    controllerRef: { current: controller },
    showLine: vi.fn(),
  };
  return {
    activity, registry, controller, plan,
    run: () => runDirectiveActivity({
      requestId: 'wire-tree-runner',
      rootRequestId: 'tree-runner',
      command: {
        kind: 'sequence',
        items: [
          { atMs: 0, directive: { kind: 'prop', prop: 'teacup', action: 'attach' } },
          { atMs: 1, directive: { kind: 'prop', prop: 'book', action: 'attach' } },
          { atMs: 1_000, directive: { kind: 'prop', prop: 'pen', action: 'attach' } },
        ],
        totalMs: 5_000,
      },
    }, {
      options: () => options,
      propPlan: plan,
      activity,
      finalizeTrace: (item) => registry.finalize(item),
    }),
  };
}

describe('A1 production directive-runner child tree', () => {
  it('父取消传播给两个真实 prop child signal；Promise 结算仅表示旧 pending 退出', async () => {
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    const signals: AbortSignal[] = [];
    const harness = setup((_id, _on, signal) => {
      signals.push(signal!);
      return signals.length === 1 ? first.promise : second.promise;
    });
    const outcome = harness.run();

    await vi.waitFor(() => expect(signals).toHaveLength(2));
    expect(harness.activity.children?.openCount).toBe(2);
    expect(harness.activity.children?.snapshot().map((item) => ({
      activityId: item.activityId, parentActivityId: item.parentActivityId,
      rootActivityId: item.rootActivityId, generation: item.generation,
    }))).toEqual([0, 1].map((index) => ({
      activityId: `pet-activity:tree-runner:step:${index}`,
      parentActivityId: 'pet-activity:tree-runner',
      rootActivityId: 'pet-activity:tree-runner',
      generation: 2,
    })));

    cancelActivitySideEffects(harness.activity, null, undefined, 'dnd', '勿扰时段');
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(signals.map((signal) => signal.reason)).toEqual(['dnd', 'dnd']);
    expect(harness.activity.children?.openCount).toBe(2);

    harness.registry.recordResult(harness.activity, {
      ok: false, reason: 'dnd', detail: '勿扰时段', status: 'aborted',
    });
    expect(harness.registry.settle(harness.activity)).toBe(true);
    harness.registry.finalize(harness.activity);
    expect(harness.registry.recent()).toEqual([]);

    first.resolve(false);
    await vi.waitFor(() => expect(harness.activity.children?.openCount).toBe(1));
    harness.registry.finalize(harness.activity);
    expect(harness.registry.recent()).toEqual([]);

    second.resolve(false);
    await expect(outcome).resolves.toMatchObject({ status: 'aborted', reason: 'dnd' });
    await vi.waitFor(() => expect(harness.activity.children?.openCount).toBe(0));
    // 注意：openCount=0 仍只代表 execute Promise 已结算，不证明座椅起身等帧资源结束。
    await vi.waitFor(() => expect(harness.registry.recent()).toHaveLength(1));
    expect(harness.registry.recent()[0]?.steps.map((step) => `${step.index}:${step.status}`)).toEqual([
      '0:started', '1:started', '2:skipped', '0:aborted', '1:aborted',
    ]);
    expect(harness.registry.snapshot()).toEqual([]);
  });
});
