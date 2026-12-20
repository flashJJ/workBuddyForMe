import { describe, expect, it } from 'vitest';
import type { PetRoamingSignalSnapshot } from '@wbfm/shared/pet';
import type { RoamState } from '../motion/pet-roaming';
import { PetRoamingSupervisor } from './pet-roaming-supervisor';
import type { PetRoamingSignalSource } from './pet-roaming-signals';

function createHarness() {
  const calls: string[] = [];
  let state: RoamState = 'idle';
  let approachActive = false;
  const signals: PetRoamingSignalSource = {
    read: (): PetRoamingSignalSnapshot => ({
      locked: false, suspended: false, fullscreen: false, meeting: false,
      presentation: false, onBattery: false, remoteSession: false,
    }),
    refresh: () => undefined,
    subscribe: () => () => undefined,
    setExternalSignal: () => undefined,
    setPowerMonitor: () => undefined,
    dispose: () => undefined,
  };
  const supervisor = new PetRoamingSupervisor({
    host: {
      isOpen: () => true,
      getRoamState: () => state,
      isApproachMovementActive: () => approachActive,
      startRoam: () => false,
      pauseRoam: () => false,
      resumeRoam: () => false,
      stopRoam: (reason) => { calls.push(`stop:${reason}`); state = 'stopped'; },
      returnRoamHome: () => false,
    },
    signals,
  });
  return { calls, supervisor, setState: (next: RoamState) => { state = next; }, setApproachActive: (v: boolean) => { approachActive = v; } };
}

describe('v7.9 Task 6 approach 移动不被漫游关闭 sync 误停', () => {
  it('approach 移动期间 config 关闭的 sync 不按 disabled 停止；结束后恢复原行为', () => {
    const h = createHarness();
    h.setState('moving');
    h.setApproachActive(true);
    h.supervisor.sync('test');
    expect(h.calls).toEqual([]);
    h.setApproachActive(false);
    h.supervisor.sync('test');
    expect(h.calls).toEqual(['stop:disabled']);
  });
});
