import { describe, expect, it, vi } from 'vitest';
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent, PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../../motion/pet-roaming';
import { ApproachCoordinator } from '../approach-coordinator';
import type { ApproachMoveStart } from '../approach-contracts';

const PET_SIZE = { width: 271, height: 480 };
const BOUNDS = { x: 100, y: 500, width: 271, height: 480 };
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const CTX: PetSpatialContext = {
  ...BOUNDS, windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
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

function roamSnapshot(
  state: RoamSnapshot['state'], stopReason: string | null,
  patch: Partial<RoamSnapshot> = {},
): RoamSnapshot {
  return {
    state, movementId: null, position: { x: BOUNDS.x, y: BOUNDS.y },
    home: { x: BOUNDS.x, y: BOUNDS.y }, path: [], targetIndex: 1, direction: 1,
    turns: 0, stopReason, pausedReason: null, distanceMovedDip: 0, writeCount: 0,
    speedDip: 76.28, ...patch,
  };
}

function setup() {
  let now = 1_200;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let signals: PetRoamingSignalSnapshot = { ...quietSignals };
  let privacyActive = false;
  let destroyed = false;
  const listeners = new Set<() => void>();
  const events: PetApproachEvent[] = [];
  const starts: ApproachMoveStart[] = [];
  let startResult = true;
  const startMove = vi.fn((move: ApproachMoveStart) => {
    starts.push(move);
    return startResult;
  });
  const stopMove = vi.fn();
  const deps = {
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
    getSpatialContext: () => (destroyed ? null : CTX),
    getDisplayGeometry: () => ({ geometryVersion: 7, observedAt: 1_000, displays: [{
      displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
      boundsPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
      workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
      boundsDip: { x: 0, y: 0, width: 1920, height: 1040 }, observedAt: 1_000,
    }] }),
    getWorkArea: () => WORK_AREA,
    getPetSize: () => PET_SIZE,
    getWindow: () => ({ isDestroyed: () => destroyed, getBounds: () => ({ ...BOUNDS }) }),
    getSignals: () => signals,
    subscribeSignals: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refreshSignals: () => undefined,
    isPrivacyActive: () => privacyActive,
    startMove,
    stopMove,
    sendEvent: (event: PetApproachEvent) => { events.push(event); },
  };
  const coordinator = new ApproachCoordinator(deps);
  const setSignal = (patch: Partial<PetRoamingSignalSnapshot>) => {
    signals = { ...signals, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) break;
      timers.delete(id);
      timer.fn();
    }
  };
  return {
    coordinator, events, starts, startMove, stopMove, listeners, timers, setSignal, advance,
    setPrivacy: (active: boolean) => { privacyActive = active; },
    setDestroyed: (value: boolean) => { destroyed = value; },
    setStartResult: (value: boolean) => { startResult = value; },
  };
}

describe('v7.9 ApproachCoordinator 真实移动接线', () => {
  it('go 可达：经注入移动接口向 anchor 单程移动，绑定 movementId/windowGeneration/observationGeneration', () => {
    const h = setup();
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    expect(h.startMove).toHaveBeenCalledTimes(1);
    const move = h.starts[0]!;
    expect(move).toEqual({
      movementId: 'approach-3-1:s1', allowedDisplayId: 'd1',
      pathDip: [{ x: 100, y: 500 }, { x: 525, y: 528 }],
    });
    const last = h.events.at(-1)!;
    expect(last).toMatchObject({
      windowGeneration: 3, geometryVersion: 7, origin: 'user-request',
      snapshot: { phase: 'approaching', movementId: move.movementId, windowGeneration: 3 },
      decision: { outcome: 'approach', accepted: true, phase: 'approaching' },
    });
    const moveIntent = last.decision!.intents.find((intent) => intent.kind === 'spatial.move');
    expect(moveIntent).toMatchObject({
      movementId: move.movementId, windowGeneration: 3, observationGeneration: 4,
    });
    expect(h.listeners.size).toBe(1);
  });

  it('到达 anchor：停止移动并 confirmArrival 进入 indicating，随后无额外移动', () => {
    const h = setup();
    h.coordinator.requestApproach({ target, roamingAllowed: true });
    h.coordinator.handleRoamState(roamSnapshot('stopped', 'arrived', {
      position: { x: 525, y: 528 },
    }));
    const last = h.events.at(-1)!;
    expect(last.snapshot.phase).toBe('indicating');
    expect(last.snapshot.indication).toMatchObject({
      targetId: 'target-1', observationGeneration: 4,
    });
    expect(last.decision).toMatchObject({ outcome: 'indicate', phase: 'indicating' });
    expect(h.startMove).toHaveBeenCalledTimes(1);
    expect(h.stopMove).not.toHaveBeenCalled();
  });

  it('位置不匹配的到达降级 look_in_place，不进入指示', () => {
    const h = setup();
    h.coordinator.requestApproach({ target, roamingAllowed: true });
    h.coordinator.handleRoamState(roamSnapshot('stopped', 'arrived', {
      position: { x: 100, y: 500 },
    }));
    const last = h.events.at(-1)!;
    expect(last.snapshot.phase).toBe('looking');
    expect(last.snapshot.indication).toBeNull();
    expect(last.decision).toMatchObject({ outcome: 'look', reason: 'position-mismatch' });
  });

  it('no-go/歧义/不可达零移动：只产生 look_in_place/unavailable 快照', () => {
    const cases: Array<[string, Parameters<ApproachCoordinator['requestApproach']>[0]]> = [
      ['no-go', { target, roamingAllowed: false }],
      ['ambiguous', {
        target: { ...target, verificationState: 'needs_confirmation', actionable: false },
        roamingAllowed: true,
      }],
      ['unavailable', {
        target: { ...target, targetRect: { ...target.targetRect!, geometryVersion: 6 } },
        roamingAllowed: true,
      }],
    ];
    for (const [name, request] of cases) {
      const h = setup();
      expect(h.coordinator.requestApproach(request), name).toBe(true);
      expect(h.startMove, name).not.toHaveBeenCalled();
      expect(h.stopMove, name).not.toHaveBeenCalled();
      const last = h.events.at(-1)!;
      expect(last.snapshot.phase, name).toBe('looking');
      expect(last.decision!.intents.some((intent) => intent.kind === 'spatial.move'), name).toBe(false);
    }
  });

  it('目标变化替换会话：旧 movement/旧到达回调失效，新会话继续 approach', () => {
    const h = setup();
    h.coordinator.requestApproach({ target, roamingAllowed: true });
    const oldMove = h.starts[0]!.movementId;
    const next = { ...target, observationGeneration: 5, targetRect: { ...target.targetRect!, x: 400 } };
    expect(h.coordinator.requestApproach({ target: next, roamingAllowed: true })).toBe(true);
    expect(h.stopMove).toHaveBeenCalledWith('replaced');
    const newMove = h.starts[1]!.movementId;
    expect(newMove).not.toBe(oldMove);
    const stale = h.coordinator.handleArrival(oldMove, {
      x: 525, y: 528, ...PET_SIZE, displayId: 'd1', geometryVersion: 7,
    });
    expect(stale).toMatchObject({ outcome: 'rejected', accepted: false, reason: 'stale-movement' });
    const last = h.events.at(-1)!;
    expect(last.snapshot).toMatchObject({ phase: 'approaching', movementId: newMove, epoch: 2 });
    expect(last.snapshot.indication).toBeNull();
  });

  it('移动被拒（startMove=false）回退停止，不保留会话', () => {
    const h = setup();
    h.setStartResult(false);
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(false);
    expect(h.events.at(-1)!.snapshot.phase).toBe('stopped');
    expect(h.events.at(-1)!.snapshot.stopReason).toBe('movement-rejected');
  });
});

describe('v7.9 ApproachCoordinator 暂停/接管/关窗/过期', () => {
  it('外部暂停矩阵：锁屏/睡眠/会议/演示/全屏/隐私停止移动并清理订阅', () => {
    const matrix: Array<[string, (h: ReturnType<typeof setup>) => void, string]> = [
      ['locked', (h) => h.setSignal({ locked: true }), 'locked'],
      ['sleeping', (h) => h.setSignal({ suspended: true }), 'sleeping'],
      ['meeting', (h) => h.setSignal({ meeting: true }), 'meeting'],
      ['presentation', (h) => h.setSignal({ presentation: true }), 'meeting'],
      ['fullscreen', (h) => h.setSignal({ fullscreen: true }), 'fullscreen'],
      ['privacy', (h) => { h.setPrivacy(true); h.coordinator.checkPauseSignals(); }, 'privacy'],
    ];
    for (const [name, trigger, expected] of matrix) {
      const h = setup();
      h.coordinator.requestApproach({ target, roamingAllowed: true });
      const moveId = h.starts[0]!.movementId;
      trigger(h);
      expect(h.stopMove, name).toHaveBeenCalledWith('approach-paused');
      const last = h.events.at(-1)!;
      expect(last.snapshot, name).toMatchObject({ phase: 'stopped', stopReason: expected, sessionId: null });
      expect(h.listeners.size, name).toBe(0);
      expect(h.timers.size, name).toBe(0);
      const late = h.coordinator.handleArrival(moveId, {
        x: 525, y: 528, ...PET_SIZE, displayId: 'd1', geometryVersion: 7,
      });
      expect(late, name).toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });
    }
  });

  it('请求时已处于暂停信号：零移动且拒绝启动', () => {
    const h = setup();
    h.setSignal({ locked: true });
    expect(h.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(false);
    expect(h.startMove).not.toHaveBeenCalled();
    expect(h.events.at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'locked' });
  });

  it('用户拖拽接管/抢占/归位：停止会话且无旧回调继续接近', () => {
    for (const reason of ['drag', 'preempted', 'return-home']) {
      const h = setup();
      h.coordinator.requestApproach({ target, roamingAllowed: true });
      const moveId = h.starts[0]!.movementId;
      if (reason === 'return-home') h.coordinator.handleRoamState(roamSnapshot('returning', null));
      else h.coordinator.handleRoamState(roamSnapshot('stopped', reason));
      const last = h.events.at(-1)!;
      const expected = reason === 'drag' || reason === 'preempted' ? 'user-takeover' : reason;
      expect(last.snapshot.phase, reason).toBe('stopped');
      expect(last.snapshot.stopReason, reason).toBe(expected);
      expect(last.snapshot.sessionId, reason).toBeNull();
      const late = h.coordinator.handleArrival(moveId, {
        x: 525, y: 528, ...PET_SIZE, displayId: 'd1', geometryVersion: 7,
      });
      expect(late.outcome, reason).toBe('rejected');
    }
  });

  it('目标过期：定时清理并停止移动；clear 取消', () => {
    const h = setup();
    const soon = { ...target, expiresAt: 2_000 };
    expect(h.coordinator.requestApproach({ target: soon, roamingAllowed: true })).toBe(true);
    expect(h.timers.size).toBe(1);
    h.advance(800);
    expect(h.stopMove).toHaveBeenCalledWith('target-expired');
    expect(h.events.at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'target-expired' });
    expect(h.listeners.size).toBe(0);

    const c = setup();
    c.coordinator.requestApproach({ target, roamingAllowed: true });
    c.coordinator.clear();
    expect(c.stopMove).toHaveBeenCalledWith('cleared');
    expect(c.events.at(-1)!.snapshot.sessionId).toBeNull();
    expect(c.listeners.size).toBe(0);
  });

  it('窗口关闭：清理订阅/定时器/当前事件，旧回调被拒绝', () => {
    const h = setup();
    h.coordinator.requestApproach({ target, roamingAllowed: true });
    const moveId = h.starts[0]!.movementId;
    h.coordinator.onWindowClosed();
    expect(h.listeners.size).toBe(0);
    expect(h.timers.size).toBe(0);
    expect(h.coordinator.currentEvent()).toBeNull();
    const late = h.coordinator.handleArrival(moveId, {
      x: 525, y: 528, ...PET_SIZE, displayId: 'd1', geometryVersion: 7,
    });
    expect(late.outcome).toBe('rejected');
  });
});
