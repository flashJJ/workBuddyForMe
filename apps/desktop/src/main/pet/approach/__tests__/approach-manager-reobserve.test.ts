import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import {
  PET_APPROACH_EVENT_CHANNEL, type PetApproachEvent, type PetRoamingSignalSnapshot,
} from '@wbfm/shared/pet';
import type { PetRoamingSignalSource } from '../../roaming/pet-roaming-signals';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn() } }));

import { PetManager } from '../../pet-manager';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../../pet-test-fixtures';
import type { ApproachTargetObservation } from '../approach-reobserve';

const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 2, observedAt: 1,
  displays: [{
    displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
    workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1,
  }],
};
const target: SpatialTarget = {
  targetId: 't1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '10', processId: 42, uiaPath: 'RuntimeId:42.123' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
  },
  approachAnchor: null, observedAt: 0, expiresAt: 30_000,
};
const validObservation: ApproachTargetObservation = {
  available: true, targetId: 't1', providerIdentity: target.providerIdentity,
  observationGeneration: 4, verificationState: 'verified', occlusion: 'visible',
  rect: target.targetRect, display: { displayId: '1', geometryVersion: 2, scaleFactor: 1 },
  observedAt: 1_000, actionable: false,
};

describe('v7.9 Task 5/6 P2 PetManager 只读 reobserve 注入接线', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-approach-reobserve-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks(); });

  function createManager() {
    const main = createFakeMain();
    const ipc = createFakeIpc();
    const base = createFakePetWindow();
    const state = { x: 100, y: 400, width: 270, height: 480 };
    base.win.getBounds = vi.fn(() => ({ ...state }));
    state.width = 270; state.height = 480;
    const listeners = new Set<() => void>();
    let snapshot: PetRoamingSignalSnapshot = {
      locked: false, suspended: false, fullscreen: false, meeting: false,
      presentation: false, onBattery: false, remoteSession: false,
    };
    const signals: PetRoamingSignalSource = {
      read: () => ({ ...snapshot }), refresh: () => undefined,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      setExternalSignal: (name, active) => {
        if (snapshot[name] === active) return;
        snapshot = { ...snapshot, [name]: active };
        for (const listener of [...listeners]) listener();
      },
      setPowerMonitor: () => undefined, dispose: () => listeners.clear(),
    };
    const manager = new PetManager({
      userDataDir: dir, boot: null, getMainWindow: () => main, createWindow: () => base.win,
      getCursor: () => ({ x: 0, y: 0 }), getWorkArea: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
      getDisplayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
      getDisplayGeometry: () => geometry, getWindowDisplayId: () => '1', listWindows: () => [],
      showContextMenu: () => undefined, roamingSignals: signals, now: () => 1_000,
      setInterval: vi.fn(() => 1) as unknown as typeof setInterval,
      clearInterval: vi.fn() as unknown as typeof clearInterval,
      setTimeout: vi.fn(() => 1) as unknown as typeof setTimeout,
      clearTimeout: vi.fn() as unknown as typeof clearTimeout,
    });
    manager.registerIpc(ipc.ipc);
    return { manager, base, ipc };
  }

  function eventsOf(wc: { send: (channel: string, ...args: unknown[]) => unknown }): PetApproachEvent[] {
    return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls
      .filter(([channel]) => channel === PET_APPROACH_EVENT_CHANNEL)
      .map(([, event]) => event as PetApproachEvent);
  }
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('注入只读复核失败时不启动移动并停止；撤销注入后恢复旧行为', async () => {
    const { manager, base } = createManager();
    await manager.open('haru');
    manager.setApproachReobserveTarget(async () => ({ available: false, reason: 'window-not-available' }));
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    await flush();
    expect(base.setPosition).not.toHaveBeenCalled();
    expect(eventsOf(base.wc).at(-1)!.snapshot).toMatchObject({
      phase: 'stopped', stopReason: 'window-unavailable',
    });
    manager.setApproachReobserveTarget(null);
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    expect(eventsOf(base.wc).at(-1)!.snapshot.phase).toBe('approaching');
    await manager.close();
  });

  it('注入只读复核通过才启动移动，并在到达前复核', async () => {
    const { manager, base } = createManager();
    await manager.open('haru');
    const calls: string[] = [];
    manager.setApproachReobserveTarget(async (request) => {
      calls.push(request.phase);
      return validObservation;
    });
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    await flush();
    expect(calls).toEqual(['pre-move']);
    expect(eventsOf(base.wc).at(-1)!.snapshot.phase).toBe('approaching');
    await manager.close();
  });
});
