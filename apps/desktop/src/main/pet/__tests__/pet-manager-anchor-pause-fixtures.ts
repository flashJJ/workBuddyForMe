/** PetManager 锚点暂停测试夹具（批次 22 从 pet-manager-anchor-pause.test.ts 外提，守 260 行预警） */
import { vi } from 'vitest';
import {
  PET_WINDOW_ANCHOR_STATE_CHANNEL,
  type PetRoamingSignalSnapshot,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import type { PetManager } from '../pet-manager';
import type { PetWebContentsLike } from '../pet-types';
import type { PetRoamingSignalSource } from '../roaming/pet-roaming-signals';
import type { PetSitController } from '../../pet-sit/pet-sit-controller';

export const UNPAUSED: PetRoamingSignalSnapshot = {
  locked: false, suspended: false, fullscreen: false,
  meeting: false, presentation: false, onBattery: false, remoteSession: false,
};

export function anchorEvents(wc: PetWebContentsLike): PetWindowAnchorStateEvent[] {
  return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls
    .filter((call) => call[0] === PET_WINDOW_ANCHOR_STATE_CHANNEL)
    .map((call) => call[1] as PetWindowAnchorStateEvent);
}

export function makeSignals(initial: PetRoamingSignalSnapshot = UNPAUSED) {
  let snapshot = { ...initial };
  const listeners = new Set<() => void>();
  const stats = { subscribes: 0, unsubscribes: 0 };
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const source: PetRoamingSignalSource = {
    read: () => ({ ...snapshot }),
    refresh: () => undefined,
    subscribe: (listener) => {
      stats.subscribes += 1;
      listeners.add(listener);
      return () => {
        stats.unsubscribes += 1;
        listeners.delete(listener);
      };
    },
    setExternalSignal: (name, active) => {
      if (snapshot[name] === active) return;
      snapshot = { ...snapshot, [name]: active };
      notify();
    },
    setPowerMonitor: () => undefined,
    dispose: () => { listeners.clear(); },
  };
  return {
    source, stats,
    listenerCount: () => listeners.size,
    set: (patch: Partial<PetRoamingSignalSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
      notify();
    },
  };
}

export function sitOf(manager: PetManager): PetSitController {
  return (manager as unknown as { roaming: { sit: PetSitController } }).roaming.sit;
}
