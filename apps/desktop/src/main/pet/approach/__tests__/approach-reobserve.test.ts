import { describe, expect, it, vi } from 'vitest';
import { ApproachCoordinator } from '../approach-coordinator';
import type { PetApproachEvent } from '@wbfm/shared/pet';
import type { ApproachReobserveRequest, ApproachTargetObservation } from '../approach-reobserve';
import { CTX, GEOMETRY, PET_SIZE, WORK_AREA, flush, identity, observation, quietSignals, roamArrived, setup, target } from './approach-reobserve-fixtures';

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
});
