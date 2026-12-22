import { describe, expect, it, vi } from 'vitest';
import type { ApproachTargetObservation } from '../approach-reobserve';
import { flush, identity, observation, roamArrived, setup, target } from './approach-reobserve-fixtures';

describe('v7.9 Task 5/6 P2 到达前只读 reobserve 门禁 · 迟到与异常', () => {
  it('复核期间目标 TTL 到期：定时器取消并丢弃迟到成功结果', async () => {
    let resolveReobserve: ((value: ApproachTargetObservation) => void) | null = null;
    const reobserve = vi.fn(() => new Promise<ApproachTargetObservation>((resolve) => {
      resolveReobserve = resolve;
    }));
    const h = setup(reobserve);
    const soon = { ...target, expiresAt: 2_000 };
    expect(h.coordinator.requestApproach({ target: soon, roamingAllowed: true })).toBe(true);
    h.advance(800);
    expect(h.events.at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'target-expired' });
    resolveReobserve!(observation());
    await flush();
    expect(h.startMove).not.toHaveBeenCalled();
    expect(h.events.at(-1)!.snapshot.phase).toBe('stopped');
  });

  it('取消/替换/复位后的迟到 reobserve 不启动移动也不确认到达', async () => {
    const deferred = () => {
      const pending: Array<(value: ApproachTargetObservation) => void> = [];
      const reobserve = vi.fn(() => new Promise<ApproachTargetObservation>((resolve) => {
        pending.push(resolve);
      }));
      return { reobserve, pending };
    };
    const cancelledDeps = deferred();
    const cancelled = setup(cancelledDeps.reobserve);
    expect(cancelled.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    cancelled.coordinator.clear();
    cancelledDeps.pending[0]!(observation());
    await flush();
    expect(cancelled.startMove).not.toHaveBeenCalled();
    expect(cancelled.events.at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'cleared' });

    const replacedDeps = deferred();
    const replaced = setup(replacedDeps.reobserve);
    expect(replaced.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    const next = { ...target, observationGeneration: 5, providerIdentity: { ...identity, uiaPath: 'window/other' } };
    expect(replaced.coordinator.requestApproach({ target: next, roamingAllowed: true })).toBe(true);
    replacedDeps.pending[0]!(observation());
    await flush();
    expect(replaced.startMove).not.toHaveBeenCalled();
    const last = replaced.events.at(-1)!;
    expect(last.snapshot).toMatchObject({ phase: 'approaching', indication: null });
    expect(last.snapshot.target).toMatchObject({ targetId: 'target-1', observationGeneration: 5 });

    const arrivalDeps = deferred();
    const arrivalStale = setup(arrivalDeps.reobserve);
    expect(arrivalStale.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    arrivalDeps.pending[0]!(observation());
    await flush();
    expect(arrivalStale.startMove).toHaveBeenCalledTimes(1);
    arrivalStale.coordinator.handleRoamState(roamArrived());
    arrivalStale.coordinator.reset('window-changed');
    arrivalDeps.pending[1]!(observation());
    await flush();
    expect(arrivalStale.events.some((event) => event.snapshot.phase === 'indicating')).toBe(false);
    expect(arrivalStale.coordinator.currentEvent()).toBeNull();
  });

  it('pre-arrival 旧 Promise 在 clear 后不确认到达', async () => {
    let call = 0;
    const pending: Array<(value: ApproachTargetObservation) => void> = [];
    const reobserve = vi.fn(() => {
      call += 1;
      if (call === 1) return Promise.resolve(observation());
      return new Promise<ApproachTargetObservation>((resolve) => { pending.push(resolve); });
    });
    const h = setup(reobserve);
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    await flush();
    h.coordinator.handleRoamState(roamArrived());
    h.coordinator.clear('user-cancelled');
    pending[0]!(observation());
    await flush();
    expect(h.events.at(-1)!.snapshot).toMatchObject({
      phase: 'stopped', stopReason: 'user-cancelled', indication: null,
    });
  });

  it('无 reobserve 注入保持同步旧行为（不等待复核可直接到达指示）', () => {
    const h = setup();
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    expect(h.startMove).toHaveBeenCalledTimes(1);
    h.coordinator.handleRoamState(roamArrived());
    expect(h.events.at(-1)!.snapshot.phase).toBe('indicating');
  });

  it('reobserve 抛错/迟到的异常按 reobserve-failed 取消', async () => {
    const h = setup(async () => { throw new Error('boom'); });
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    await flush();
    expect(h.startMove).not.toHaveBeenCalled();
    expect(h.events.at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'reobserve-failed' });
  });
});
