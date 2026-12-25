import { describe, expect, it, vi } from 'vitest';
import type { PetRoamingSignalSnapshot } from '@wbfm/shared/pet';
import { UNPAUSED } from '../../__tests__/pet-manager-anchor-pause-fixtures';
import type { WindowAnchorStatus } from '../../../pet-sit/window-anchor';
import { PetAnchorPauseGuard, type AnchorPauseGuardDeps } from '../anchor-pause-guard';

function setup(initial: Partial<PetRoamingSignalSnapshot> = {}) {
  let snapshot = { ...UNPAUSED, ...initial };
  let listener: (() => void) | null = null;
  const releasePower = vi.fn();
  const signals = {
    read: () => ({ ...snapshot }),
    refresh: vi.fn(),
    subscribe: vi.fn((fn: () => void) => {
      listener = fn;
      return () => { listener = null; };
    }),
    retainPowerEvents: vi.fn(() => releasePower),
  };
  let status: WindowAnchorStatus = 'idle';
  const sit = {
    getAnchorSnapshot: () => ({ status }),
    pauseAnchor: vi.fn(),
    resumeAnchor: vi.fn(),
  };
  const guard = new PetAnchorPauseGuard({ signals, sit } as unknown as AnchorPauseGuardDeps);
  return {
    guard, signals, sit, releasePower,
    setStatus: (next: WindowAnchorStatus) => { status = next; },
    setSnapshot: (patch: Partial<PetRoamingSignalSnapshot>) => { snapshot = { ...snapshot, ...patch }; },
    fire: () => listener?.(),
  };
}

describe('v7.35 M3：PetAnchorPauseGuard（从 PetManager 纯搬运外迁）', () => {
  it('readPaused 按保守暂停矩阵判定，异常回落暂停', () => {
    const ctx = setup();
    expect(ctx.guard.readPaused()).toBe(false);
    ctx.setSnapshot({ fullscreen: true });
    expect(ctx.guard.readPaused()).toBe(true);
    ctx.signals.refresh.mockImplementation(() => { throw new Error('probe failed'); });
    expect(ctx.guard.readPaused()).toBe(true);
  });

  it('syncWatch：attached 仅保留电源监听不订阅；paused 订阅并保留；释放后全部清理', () => {
    const ctx = setup();
    ctx.guard.syncWatch('attached');
    expect(ctx.signals.subscribe).not.toHaveBeenCalled();
    expect(ctx.signals.retainPowerEvents).toHaveBeenCalledTimes(1);
    ctx.guard.syncWatch('paused');
    expect(ctx.signals.subscribe).toHaveBeenCalledTimes(1);
    expect(ctx.signals.retainPowerEvents).toHaveBeenCalledTimes(1);
    ctx.guard.releaseWatch();
    ctx.guard.releasePower();
    expect(ctx.signals.subscribe.mock.results[0]!.value).toBeInstanceOf(Function);
    expect(ctx.releasePower).toHaveBeenCalledTimes(1);
  });

  it('paused 状态下信号解除后经订阅回调恢复锚点', () => {
    const ctx = setup();
    ctx.setStatus('paused');
    ctx.guard.syncWatch('paused');
    ctx.fire();
    expect(ctx.sit.resumeAnchor).toHaveBeenCalledTimes(1);
  });

  it('syncState：attached 遇暂停信号立即暂停；paused 遇解除立即恢复', () => {
    const ctx = setup({ meeting: true });
    ctx.setStatus('attached');
    ctx.guard.syncState();
    expect(ctx.sit.pauseAnchor).toHaveBeenCalledWith('paused');
    const resumed = setup();
    resumed.setStatus('paused');
    resumed.guard.syncState();
    expect(resumed.sit.resumeAnchor).toHaveBeenCalledTimes(1);
  });
});
