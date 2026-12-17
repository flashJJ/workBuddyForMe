import { describe, expect, it, vi } from 'vitest';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { runDirectiveActivity } from '../directive-runner';
import { createDirectiveActivity, DirectiveActivityRegistry } from '../pet-directive-registry';
import type { PetPropPlanBridge } from '../../execute';

function setup(activityId = 'act-root') {
  const activity = createDirectiveActivity({
    requestId: 'resources-1', activityId, channels: ['body', 'prop', 'root-local'],
    generation: 1, serial: 1,
  });
  const runtime = createPerformanceSessionRuntime({ scope: 'resource-links-test' });
  const registry = new DirectiveActivityRegistry(runtime);
  registry.register(activity);
  const frame = 40;
  const controller = {
    spatialDebug: () => ({ frameId: frame }),
    sitAtProp: undefined as undefined | (() => { ok: boolean; reasons: string[] }),
    seatDebug: null as null | { sequence: { revision?: number; phase: string } },
    playVrmaDirective: vi.fn(async (
      _id: string, key: string, options?: { signal?: AbortSignal },
    ) => {
      void key; void options;
      return { ok: true as const };
    }),
    stopVrmaDirective: vi.fn(() => true),
    attachProp: vi.fn(async () => true),
    syncStageScene: vi.fn(),
    moveStageTo: vi.fn(),
    moveRevision: () => 7,
    stageMove: { x: 0, z: 0 },
  };
  const plan: PetPropPlanBridge = { get: () => [], commit: vi.fn() };
  const options = {
    quiet: false, sleeping: false, dnd: false,
    controllerRef: { current: controller }, showLine: vi.fn(),
  };
  return {
    activity, registry, controller, controllerRef: options.controllerRef,
    run: (command: Parameters<typeof runDirectiveActivity>[0]['command']) => runDirectiveActivity({
      requestId: 'wire-resources', rootRequestId: 'resources-1', command,
    }, {
      options: () => options, propPlan: plan, activity,
      finalizeTrace: (item) => registry.finalize(item),
    }),
  };
}

describe('U2-2c directive readonly resource links', () => {
  it('root VRMA 关联 requestKey/asset/观察帧，不伪造 clip/lip ID', async () => {
    const harness = setup();
    await harness.run({ kind: 'motion', id: 'vrma:wave', loop: false });
    const resources = harness.registry.snapshot()[0]?.resources ?? [];
    expect(resources).toHaveLength(1);
    expect(resources[0]).toMatchObject({
      index: -1, activityId: 'act-root', kind: 'vrma', assetId: 'vrma:wave',
      phase: 'execute-settled', observedStartFrameId: 40, observedEndFrameId: 40,
      lipAssociation: 'unavailable-without-speech-id',
      completion: {
        backend: 'vrma', assetId: 'vrma:wave', resolvedId: 'vrma:wave',
        requestKey: 'vrma:pet-directive:resources-1:1:1:1',
        loop: false, state: 'completed',
      },
      intentId: 'pet-intent:resources-1:step:0',
    });
    expect(resources[0]?.requestKey).toBe('vrma:pet-directive:resources-1:1:1:1');
    expect(resources[0]).not.toHaveProperty('clipId');
    expect(JSON.stringify(resources)).not.toContain('AbortController');
    resources[0]!.completion!.state = 'failed';
    expect(harness.registry.snapshot()[0]?.resources[0]?.completion?.state).toBe('completed');
  });

  it('并发 sequence 的 prop/root 记录按 index/activityId 隔离，move revision 不串', async () => {
    const harness = setup();
    await harness.run({
      kind: 'sequence',
      items: [
        { atMs: 0, directive: { kind: 'prop', prop: 'teacup', action: 'attach' } },
        { atMs: 0, directive: { kind: 'move', to: { slot: 'center' } } },
      ],
      totalMs: 2_000,
    });
    const resources = harness.registry.snapshot()[0]?.resources ?? [];
    expect(resources.map((item) => [item.index, item.activityId, item.kind])).toEqual([
      [0, 'act-root:step:0', 'prop'],
      [1, 'act-root:step:1', 'root'],
    ]);
    expect(resources[0]).toMatchObject({ propId: 'teacup', action: 'attach' });
    expect(resources[1]).toMatchObject({ moveRevision: 7, observedStartFrameId: 40 });
    expect(resources[0]?.moveRevision).toBeUndefined();
    expect(resources[1]?.propId).toBeUndefined();
  });

  it('热换控制器后不在旧活动 finally 采样新实例 frameId', async () => {
    const harness = setup();
    let release!: (attached: boolean) => void;
    harness.controller.attachProp.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      release = resolve;
    }));
    const pending = harness.run({ kind: 'prop', prop: 'teacup', action: 'attach' });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    harness.controllerRef.current = { replacement: true } as never;
    release(true);
    await pending;
    expect(harness.activity.resources!.snapshot()[0]).toMatchObject({
      observedStartFrameId: 40, observedEndFrameId: null,
    });
  });

  it('长 root activityId 的 resource child ID 与 children 使用同一有界派生', async () => {
    const harness = setup(`activity-${'x'.repeat(72)}`);
    await harness.run({
      kind: 'sequence',
      items: [{ atMs: 0, directive: { kind: 'motion', id: 'motion.wave' } }],
      totalMs: 1_000,
    });
    const snapshot = harness.registry.snapshot()[0]!;
    expect(snapshot.children[0]?.activityId.length).toBeLessThanOrEqual(80);
    expect(snapshot.resources[0]?.activityId).toBe(snapshot.children[0]?.activityId);
  });

  it('程序化 motion 完成回执写入资源关联：新槽 completed，旧同步槽如实 started', async () => {
    const legacy = setup();
    Object.assign(legacy.controller, { playScriptMotion: vi.fn(() => true) });
    await legacy.run({ kind: 'motion', id: 'motion.wave' });
    expect(legacy.registry.snapshot()[0]?.resources[0]?.completion).toEqual({
      backend: 'procedural', assetId: 'motion.wave', resolvedId: 'motion.wave',
      requestKey: 'motion:pet-directive:resources-1:1:1:1', loop: false, state: 'started',
    });
    expect(legacy.registry.snapshot()[0]?.resources[0]?.requestKey).toBe('motion:pet-directive:resources-1:1:1:1');

    const current = setup();
    Object.assign(current.controller, {
      playScriptMotionDirective: vi.fn(async () => ({
        ok: true as const, resolvedId: 'motion.wave-right', durationMs: 800, completion: 'completed' as const,
      })),
    });
    await current.run({ kind: 'motion', id: 'motion.wave' });
    expect(current.registry.snapshot()[0]?.resources[0]?.completion).toEqual({
      backend: 'procedural', assetId: 'motion.wave', resolvedId: 'motion.wave-right',
      requestKey: 'motion:pet-directive:resources-1:1:1:1', durationMs: 800, loop: false, state: 'completed',
    });
  });

  it('同活动重复程序化动作的 requestKey 按执行唯一，逐帧可对齐到各自 intent', async () => {
    vi.useFakeTimers();
    try {
      const harness = setup();
      Object.assign(harness.controller, { playScriptMotion: vi.fn(() => true) });
      const pending = harness.run({
        kind: 'sequence',
        items: [
          { atMs: 0, directive: { kind: 'motion', id: 'motion.wave' } },
          { atMs: 0, directive: { kind: 'motion', id: 'motion.wave' } },
        ],
        totalMs: 100,
      });
      await vi.advanceTimersByTimeAsync(2_500);
      await pending;
      const resources = harness.registry.snapshot()[0]?.resources ?? [];
      expect(resources.map((item) => item.requestKey)).toEqual([
        'motion:pet-directive:resources-1:1:1:1',
        'motion:pet-directive:resources-1:1:1:2',
      ]);
      expect(resources.map((item) => item.intentId)).toEqual([
        'pet-intent:resources-1:step:0',
        'pet-intent:resources-1:step:1',
      ]);
      expect(resources.every((item) => item.completion?.requestKey === item.requestKey)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('seat 记录 seatRevision；不同活动的 link 表互不共享', async () => {
    const harness = setup();
    harness.controller.sitAtProp = vi.fn(() => ({ ok: true, reasons: [] }));
    harness.controller.seatDebug = { sequence: { revision: 12, phase: 'seated' } };
    await harness.run({ kind: 'prop', prop: 'stool', action: 'sit' });
    expect(harness.registry.snapshot()[0]?.resources[0])
      .toMatchObject({ kind: 'prop', seatRevision: 12 });

    const next = createDirectiveActivity({
      requestId: 'resources-1', activityId: 'act-new', channels: ['body'], generation: 2, serial: 2,
    });
    expect(next.resources).toBeNull();
    harness.registry.replace(next);
    expect(harness.registry.snapshot()[0]?.activityId).toBe('act-new');
    expect(harness.registry.snapshot()[0]?.resources).toEqual([]);
  });
});
