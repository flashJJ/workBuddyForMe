import { describe, expect, it, vi } from 'vitest';
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import {
  ApproachExternalSignalsController,
  type ApproachExternalProbe,
  type ApproachMouseHookFactory,
} from '..';
import type {
  ApproachReobserveFn,
  ApproachReobserveRequest,
  ApproachTargetObservation,
} from '../../approach-reobserve';
import {
  TARGET,
  approachEvent,
  createFakeHook,
  createFakeScheduler,
  flushMicrotasks,
  matchObservation,
} from './fixtures';

function mount(opts: {
  probe?: ApproachExternalProbe | null;
  isPointInsidePet?: (x: number, y: number) => boolean;
  isPointInsideTarget?: (x: number, y: number) => boolean;
  hookFactory?: ApproachMouseHookFactory | null;
  confirmCount?: number;
  reobserve?: ApproachReobserveFn | null;
  getDisplayGeometry?: () => DisplayGeometrySnapshot | null;
  now?: () => number;
} = {}) {
  const sent: unknown[] = [];
  const logs: string[] = [];
  const hook = createFakeHook();
  const scheduler = createFakeScheduler();
  const controller = new ApproachExternalSignalsController({
    send: (signal) => sent.push(signal),
    isPointInsidePet: opts.isPointInsidePet ?? (() => false),
    isPointInsideTarget: opts.isPointInsideTarget ?? (() => false),
    probe: opts.probe ?? null,
    reobserve: opts.reobserve ?? null,
    hookFactory: opts.hookFactory === undefined ? hook.factory : opts.hookFactory,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    pollIntervalMs: 1000,
    pollMaxIntervalMs: 4000,
    confirmCount: opts.confirmCount ?? 2,
    throttleMs: 0,
    now: opts.now ?? (() => 1000),
    ...(opts.getDisplayGeometry ? { getDisplayGeometry: opts.getDisplayGeometry } : {}),
    log: (code) => logs.push(code),
  });
  controller.sync(approachEvent({ phase: 'indicating' }));
  return { controller, sent, logs, hook, scheduler };
}

async function wheelSent(observation: ApproachTargetObservation, insideTarget = true) {
  const probe = vi.fn(async () => observation);
  const h = mount({ probe, confirmCount: 1, isPointInsideTarget: () => insideTarget });
  h.hook.emit({ kind: 'wheel', x: 5, y: 5 });
  await flushMicrotasks();
  const result = { sent: [...h.sent], probeCalls: probe.mock.calls.length };
  h.controller.dispose();
  return result;
}

describe('v7.9 Task 6 desktop 只读钩子事件（注入模拟，不触碰真实输入）', () => {
  it('点击：桌宠内忽略，桌宠外发 user-clicked-elsewhere', () => {
    const inside = mount({ isPointInsidePet: () => true });
    inside.hook.emit({ kind: 'click', x: 1, y: 2 });
    expect(inside.sent).toEqual([]);
    inside.controller.dispose();

    const outside = mount({ isPointInsidePet: () => false });
    outside.hook.emit({ kind: 'click', x: 1, y: 2 });
    expect(outside.sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'user-clicked-elsewhere' },
    ]);
    outside.controller.dispose();
  });

  it('滚轮：仅目标区域触发只读 probe；窗口关闭/遮挡/失配映射明确 reason，探针限制不误判', async () => {
    expect((await wheelSent(matchObservation(), false)).probeCalls).toBe(0);
    expect((await wheelSent(matchObservation())).sent).toEqual([]);
    expect((await wheelSent(matchObservation({
      rect: { ...TARGET.targetRect!, x: 640 },
    }))).sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'scroll-gone' },
    ]);
    expect((await wheelSent(matchObservation({
      occlusion: 'occluded', verificationState: 'unverified',
    }))).sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' },
    ]);
    expect((await wheelSent({
      available: false, reason: 'window-not-available', observedAt: 10,
    })).sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'window-closed' },
    ]);
    expect((await wheelSent({
      available: false, reason: 'permission-denied', observedAt: 10,
    })).sent).toEqual([]);
  });

  it('钩子工厂抛错安全降级：记录脱敏 code，只读轮询仍工作', async () => {
    const probe = vi.fn(async () => matchObservation({
      occlusion: 'occluded', verificationState: 'unverified',
    }));
    const h = mount({
      probe,
      confirmCount: 1,
      hookFactory: () => { throw new Error('native-hook-boom'); },
    });
    expect(h.logs).toContain('hook-unavailable');
    expect(h.logs.join('|')).not.toContain('native-hook-boom');
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(h.sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' },
    ]);
    h.controller.dispose();
  });
});

describe('v7.9 Task 6 desktop 只读轮询与错误降级', () => {
  it('连续确认才发信号，同 reason 去重；窗口关闭映射 window-closed', async () => {
    const probe = vi.fn(async () => matchObservation({
      occlusion: 'occluded', verificationState: 'unverified',
    }));
    const h = mount({ probe, confirmCount: 2 });
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(h.sent).toEqual([]);
    expect(h.scheduler.lastDelay()).toBe(1000);
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(h.sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' },
    ]);
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(h.sent).toHaveLength(1);
    h.controller.dispose();

    const closed = mount({
      probe: async () => ({ available: false, reason: 'window-not-available', observedAt: 10 }),
      confirmCount: 2,
    });
    closed.scheduler.runNext();
    await flushMicrotasks();
    closed.scheduler.runNext();
    await flushMicrotasks();
    expect(closed.sent).toEqual([
      { type: 'invalidation', sessionKey: 's1:1', reason: 'window-closed' },
    ]);
    closed.controller.dispose();
  });

  it('探针异常不误判、退避且成功后恢复；stop 后迟到异步结果丢弃', async () => {
    let calls = 0;
    const probe = vi.fn(async (): Promise<ApproachTargetObservation> => {
      calls += 1;
      if (calls === 1) throw new Error('uia transient');
      return matchObservation();
    });
    const h = mount({ probe, confirmCount: 2 });
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(h.sent).toEqual([]);
    expect(h.logs).toContain('probe-error');
    expect(h.scheduler.lastDelay()).toBe(2000);
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(h.scheduler.lastDelay()).toBe(1000);
    h.controller.dispose();

    let resolveProbe: ((value: ApproachTargetObservation) => void) | null = null;
    const lateProbe = vi.fn(() => new Promise<ApproachTargetObservation>((resolve) => {
      resolveProbe = resolve;
    }));
    const late = mount({ probe: lateProbe, confirmCount: 1 });
    expect(late.scheduler.runNext()).toBe(true);
    late.controller.stop();
    resolveProbe!(matchObservation({ occlusion: 'occluded', verificationState: 'unverified' }));
    await flushMicrotasks();
    expect(late.sent).toEqual([]);
  });

  it('未注入 probe 时用只读 reobserve 构造 pre-arrival 请求且不触发失效', async () => {
    const reobserve = vi.fn(async (_request: ApproachReobserveRequest) => matchObservation());
    const geometry: DisplayGeometrySnapshot = {
      geometryVersion: 2,
      observedAt: 1,
      displays: [{
        displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
        boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
        workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
        boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1,
      }],
    };
    const h = mount({ reobserve, confirmCount: 1, getDisplayGeometry: () => geometry });
    expect(h.scheduler.runNext()).toBe(true);
    await flushMicrotasks();
    expect(reobserve).toHaveBeenCalledTimes(1);
    expect(reobserve.mock.calls[0]![0]).toMatchObject({
      target: TARGET,
      displayGeometry: geometry,
      windowGeneration: 3,
      sessionId: 's1',
      epoch: 1,
      movementId: null,
      phase: 'pre-arrival',
    });
    expect(h.sent).toEqual([]);
    h.controller.dispose();
  });
});
