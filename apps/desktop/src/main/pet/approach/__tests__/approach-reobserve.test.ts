import { describe, expect, it, vi } from 'vitest';
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent, PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../../motion/pet-roaming';
import { ApproachCoordinator } from '../approach-coordinator';
import type { ApproachMoveStart } from '../approach-contracts';
import type {
  ApproachReobserveFn, ApproachReobserveRequest, ApproachTargetObservation,
} from '../approach-reobserve';

const PET_SIZE = { width: 271, height: 480 };
const BOUNDS = { x: 100, y: 500, width: 271, height: 480 };
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const CTX: PetSpatialContext = {
  ...BOUNDS, windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
const GEOMETRY: DisplayGeometrySnapshot = {
  geometryVersion: 7, observedAt: 1_000, displays: [{
    displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1040 }, observedAt: 1_000,
  }],
};
const identity = { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' };
const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4, providerIdentity: identity,
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
const quietSignals: PetRoamingSignalSnapshot = {
  locked: false, suspended: false, fullscreen: false, meeting: false,
  presentation: false, onBattery: false, remoteSession: false,
};

function observation(overrides: Partial<ApproachTargetObservation> = {}): ApproachTargetObservation {
  return {
    available: true, targetId: 'target-1', providerIdentity: identity, observationGeneration: 4,
    verificationState: 'verified', occlusion: 'visible',
    rect: target.targetRect, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 },
    observedAt: 1_200, actionable: false, ...overrides,
  };
}

function roamArrived(): RoamSnapshot {
  return {
    state: 'stopped', movementId: null, position: { x: 525, y: 528 },
    home: { x: BOUNDS.x, y: BOUNDS.y }, path: [], targetIndex: 1, direction: 1,
    turns: 0, stopReason: 'arrived', pausedReason: null, distanceMovedDip: 0, writeCount: 0,
    speedDip: 76.28,
  };
}

function setup(reobserve?: ApproachReobserveFn) {
  let now = 1_200;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const events: PetApproachEvent[] = [];
  const starts: ApproachMoveStart[] = [];
  const startMove = vi.fn((move: ApproachMoveStart) => { starts.push(move); return true; });
  const stopMove = vi.fn();
  const coordinator = new ApproachCoordinator({
    now: () => now,
    setTimeout: ((fn: () => void, delay?: number) => {
      const id = ++seq;
      timers.set(id, { fn, at: now + Math.max(0, delay ?? 0) });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
      timers.delete(id as unknown as number);
    }) as typeof clearTimeout,
    getWindowGeneration: () => 3,
    getSpatialContext: () => CTX,
    getDisplayGeometry: () => GEOMETRY,
    getWorkArea: () => WORK_AREA,
    getPetSize: () => PET_SIZE,
    getWindow: () => ({ isDestroyed: () => false, getBounds: () => ({ ...BOUNDS }) }),
    getSignals: () => ({ ...quietSignals }),
    subscribeSignals: () => () => undefined,
    refreshSignals: () => undefined,
    isPrivacyActive: () => false,
    startMove, stopMove,
    sendEvent: (event: PetApproachEvent) => { events.push(event); },
    ...(reobserve ? { reobserveTarget: reobserve } : {}),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) break;
      timers.delete(id); timer.fn();
    }
  };
  return { coordinator, events, starts, startMove, stopMove, advance };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('v7.9 Task 5/6 P2 到达前只读 reobserve 门禁', () => {
  it('移动前与到达确认前都执行只读复核；actionable=false 观察不伪造/升级目标', async () => {
    const calls: ApproachReobserveRequest[] = [];
    const reobserve = vi.fn(async (request: ApproachReobserveRequest) => {
      calls.push(request);
      return observation();
    });
    const h = setup(reobserve);
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    expect(h.startMove).not.toHaveBeenCalled();
    await flush();
    expect(h.startMove).toHaveBeenCalledTimes(1);
    expect(h.starts[0]).toMatchObject({
      movementId: 'approach-3-1:s1', allowedDisplayId: 'd1',
      pathDip: [{ x: 100, y: 500 }, { x: 525, y: 528 }],
    });
    expect(calls[0]).toMatchObject({
      phase: 'pre-move', windowGeneration: 3, sessionId: 'target-1@4:s1', epoch: 1,
      movementId: 'approach-3-1:s1', target: { targetId: 'target-1', actionable: true },
    });
    h.coordinator.handleRoamState(roamArrived());
    expect(h.events.at(-1)!.snapshot).toMatchObject({ phase: 'approaching', indication: null });
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ phase: 'pre-arrival', movementId: 'approach-3-1:s1' });
    const last = h.events.at(-1)!;
    expect(last.snapshot).toMatchObject({
      phase: 'indicating', indication: { targetId: 'target-1', observationGeneration: 4 },
    });
    expect(last.snapshot.target?.actionable).toBe(true);
    expect(last.snapshot.target?.providerIdentity).toEqual(identity);
    expect(h.startMove).toHaveBeenCalledTimes(1);
    expect(h.stopMove).not.toHaveBeenCalled();
  });

  it('已在锚点：不发起移动，仅在进入指示前执行到达复核', async () => {
    const reobserve = vi.fn(async (_request: ApproachReobserveRequest) => observation());
    const h = setup(reobserve);
    const anchored = { x: 525, y: 528, width: 271, height: 480 };
    const coordinator = new ApproachCoordinator({
      now: () => 1_200, getWindowGeneration: () => 3,
      getSpatialContext: () => ({ ...CTX, ...anchored }),
      getDisplayGeometry: () => GEOMETRY, getWorkArea: () => WORK_AREA, getPetSize: () => PET_SIZE,
      getWindow: () => ({ isDestroyed: () => false, getBounds: () => ({ ...anchored }) }),
      getSignals: () => ({ ...quietSignals }), subscribeSignals: () => () => undefined,
      isPrivacyActive: () => false, startMove: h.startMove, stopMove: h.stopMove,
      sendEvent: (event: PetApproachEvent) => { h.events.push(event); }, reobserveTarget: reobserve,
    });
    expect(coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    expect(h.startMove).not.toHaveBeenCalled();
    expect(h.events.at(-1)!.snapshot.phase).toBe('approaching');
    await flush();
    expect(reobserve).toHaveBeenCalledTimes(1);
    expect(reobserve.mock.calls[0]![0]).toMatchObject({ phase: 'pre-arrival' });
    expect(h.events.at(-1)!.snapshot.phase).toBe('indicating');
  });

  it('失败矩阵：不可用/窗口关闭/身份/代际/遮挡/未验证/移动/显示/越界/陈旧观察均取消且零移动', async () => {
    const cases: Array<[string, Partial<ApproachTargetObservation>, string]> = [
      ['window-closed', { available: false, reason: 'window-not-available' }, 'window-unavailable'],
      ['unavailable', { available: false, reason: 'permission-denied' }, 'target-unavailable'],
      ['identity', { providerIdentity: { ...identity, processId: 43 } }, 'target-mismatch'],
      ['target-id', { targetId: 'other' }, 'target-mismatch'],
      ['generation', { observationGeneration: 3 }, 'stale-target-generation'],
      ['occluded', { occlusion: 'occluded' }, 'target-occluded'],
      ['partial', { occlusion: 'partial' }, 'target-occluded'],
      ['unknown', { occlusion: 'unknown' }, 'target-occluded'],
      ['unverified', { verificationState: 'unverified' }, 'target-unverified'],
      ['moved', { rect: { ...target.targetRect!, x: 605 } }, 'target-moved'],
      ['display', { rect: { ...target.targetRect!, displayId: 'd1', geometryVersion: 6 } }, 'display-geometry-changed'],
      ['bounds', { rect: { ...target.targetRect!, x: 1900 } }, 'target-out-of-bounds'],
      ['observed-at', { observedAt: 900 }, 'stale-observation'],
      ['expired-obs', { expiresAt: 1_200 }, 'target-expired'],
    ];
    for (const [name, patch, reason] of cases) {
      const h = setup(async () => observation(patch));
      expect(h.coordinator.requestApproach({ target, roamingAllowed: true }), name).toBe(true);
      await flush();
      expect(h.startMove, name).not.toHaveBeenCalled();
      const last = h.events.at(-1)!;
      expect(last.snapshot, name).toMatchObject({ phase: 'stopped', stopReason: reason, sessionId: null });
      expect(last.decision, name).toMatchObject({ outcome: 'stopped', reason });
    }
  });

  it('到达前复核失败：不进入 indicating、不产生额外移动，按明确 reason 停止', async () => {
    let call = 0;
    const reobserve = vi.fn(async () => {
      call += 1;
      return call === 1 ? observation() : observation({ available: false, reason: 'window-not-available' });
    });
    const h = setup(reobserve);
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    await flush();
    expect(h.startMove).toHaveBeenCalledTimes(1);
    h.coordinator.handleRoamState(roamArrived());
    await flush();
    const last = h.events.at(-1)!;
    expect(last.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'window-unavailable', indication: null });
    expect(last.decision).toMatchObject({ outcome: 'stopped', reason: 'window-unavailable' });
    expect(h.startMove).toHaveBeenCalledTimes(1);
  });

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
