import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PET_APPROACH_EVENT_CHANNEL,
  PET_APPROACH_QUERY_CHANNEL,
  type PetApproachEvent,
  type PetRoamingSignalSnapshot,
} from '@wbfm/shared/pet';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn() } }));

import { PetManager } from '../../pet-manager';
import type { PetRoamingSignalSource } from '../../roaming/pet-roaming-signals';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../../pet-test-fixtures';
import { createClock, geometry, target, workArea } from './approach-manager-fixtures';

describe('v7.9 Task 5 PetManager approach 生产链路（MCP 入口 → 既有漫游移动）', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-approach-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  function createManager() {
    const clock = createClock();
    const main = createFakeMain();
    const ipc = createFakeIpc();
    const windows: Array<{
      win: ReturnType<typeof createFakePetWindow>['win'];
      wc: ReturnType<typeof createFakePetWindow>['wc'];
      state: { x: number; y: number; width: number; height: number };
      setBounds: ReturnType<typeof vi.fn>;
    }> = [];
    const createWindow = vi.fn(() => {
      const base = createFakePetWindow();
      const state = { x: 100, y: 400, width: 384, height: 512 };
      const setBounds = vi.fn((next: typeof state) => { Object.assign(state, next); });
      base.win.getBounds = vi.fn(() => ({ ...state }));
      base.win.setBounds = setBounds;
      base.win.setPosition = vi.fn((x: number, y: number) => { state.x = x; state.y = y; });
      windows.push({ win: base.win, wc: base.wc, state, setBounds });
      return base.win;
    });
    let snapshot: PetRoamingSignalSnapshot = {
      locked: false, suspended: false, fullscreen: false, meeting: false,
      presentation: false, onBattery: false, remoteSession: false,
    };
    const listeners = new Set<() => void>();
    const signals: PetRoamingSignalSource = {
      read: () => ({ ...snapshot }),
      refresh: () => undefined,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      setExternalSignal: (name, active) => {
        if (snapshot[name] === active) return;
        snapshot = { ...snapshot, [name]: active };
        for (const listener of [...listeners]) listener();
      },
      setPowerMonitor: () => undefined,
      dispose: () => listeners.clear(),
    };
    const manager = new PetManager({
      userDataDir: dir, boot: null, getMainWindow: () => main, createWindow,
      getCursor: () => ({ x: 0, y: 0 }),
      getWorkArea: () => workArea,
      getDisplayBounds: () => workArea,
      getDisplayGeometry: () => geometry,
      getWindowDisplayId: () => '1',
      listWindows: () => [],
      showContextMenu: () => undefined,
      roamingSignals: signals,
      now: clock.now,
      setInterval: clock.setInterval as unknown as typeof setInterval,
      clearInterval: clock.clearInterval as unknown as typeof clearInterval,
      setTimeout: clock.setTimeout as unknown as typeof setTimeout,
      clearTimeout: clock.clearTimeout as unknown as typeof clearTimeout,
    });
    manager.registerIpc(ipc.ipc);
    return { manager, clock, main, ipc, windows, signals };
  }

  function eventsOf(wc: { send: (channel: string, ...args: unknown[]) => unknown }): PetApproachEvent[] {
    return (wc.send as unknown as ReturnType<typeof vi.fn>).mock.calls
      .filter(([channel]) => channel === PET_APPROACH_EVENT_CHANNEL)
      .map(([, event]) => event as PetApproachEvent);
  }

  it('go 可达：真实漫游窗口写入到 anchor 后停止并进入 indicating，无额外写入', async () => {
    const { manager, clock, windows } = createManager();
    await manager.open('haru');
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    const pet = windows[0]!;
    expect(pet.setBounds).not.toHaveBeenCalled();
    expect(eventsOf(pet.wc).at(-1)!.snapshot).toMatchObject({
      phase: 'approaching', windowGeneration: 1,
    });
    expect(manager.getApproachEvent()?.snapshot.phase).toBe('approaching');
    expect(manager.getApproachEvent()?.origin).toBe('user-request');
    expect(eventsOf(pet.wc)[0]?.origin).toBe('user-request');

    clock.advance(9_000);
    expect(pet.state).toMatchObject({ x: 468, y: 496, width: 384, height: 512 });
    const last = eventsOf(pet.wc).at(-1)!;
    expect(last.snapshot.phase).toBe('indicating');
    expect(last.snapshot.indication).toMatchObject({ targetId: 't1', observationGeneration: 4 });
    expect(manager.getMotionSnapshot().active).toBeNull();
    const writes = pet.setBounds.mock.calls.length;
    clock.advance(5_000);
    expect(pet.setBounds.mock.calls.length).toBe(writes);
  });

  it('no-go/非法请求零移动；IPC 查询仅当前 pet sender 可读', async () => {
    const { manager, clock, windows, main, ipc } = createManager();
    await manager.open('haru');
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: false })).toBe(true);
    clock.advance(2_000);
    expect(windows[0]!.setBounds).not.toHaveBeenCalled();
    expect(eventsOf(windows[0]!.wc).at(-1)!.snapshot.phase).toBe('looking');
    expect(await ipc.invoke(PET_APPROACH_QUERY_CHANNEL, windows[0]!.wc)).toMatchObject({
      snapshot: { phase: 'looking' },
    });
    expect(await ipc.invoke(PET_APPROACH_QUERY_CHANNEL, main.webContents)).toBeNull();
    expect(await ipc.invoke(PET_APPROACH_QUERY_CHANNEL, { id: 'other' })).toBeNull();
    expect(manager.setApproachTarget({ action: 'set' })).toBe(false);
    expect(manager.setApproachTarget('bad')).toBe(false);
  });

  it('会议/隐私暂停信号与拖拽接管停止真实移动，之后无写入', async () => {
    const { manager, clock, windows, ipc } = createManager();
    await manager.open('haru');
    manager.setApproachTarget({ action: 'set', target, roamingAllowed: true });
    const pet = windows[0]!;
    // 真机修复：接近移动同样先转身 700ms 再写窗
    clock.advance(800);
    expect(pet.setBounds).toHaveBeenCalled();
    manager.setRoamingExternalSignal('meeting', true);
    expect(eventsOf(pet.wc).at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'meeting' });
    const writes = pet.setBounds.mock.calls.length;
    clock.advance(2_000);
    expect(pet.setBounds.mock.calls.length).toBe(writes);
    manager.setRoamingExternalSignal('meeting', false);

    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    clock.advance(100);
    ipc.emit('pet:privacy', pet.wc, 'manual');
    expect(eventsOf(pet.wc).at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'privacy' });
    ipc.emit('pet:privacy', pet.wc, 'off');

    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    ipc.emit('pet:drag-begin', pet.wc);
    expect(eventsOf(pet.wc).at(-1)!.snapshot).toMatchObject({ phase: 'stopped', stopReason: 'user-takeover' });
    ipc.emit('pet:drag-end', pet.wc);
    expect(manager.getRoamSnapshot().state).not.toBe('moving');
  });

  it('渲染层 controlApproach 仅接受白名单载荷并可取消主进程移动', async () => {
    const { manager, clock, windows } = createManager();
    await manager.open('haru');
    expect(manager.setApproachTarget({ action: 'set', target, roamingAllowed: true })).toBe(true);
    // 真机修复：接近移动同样先转身 700ms 再写窗
    clock.advance(800);
    expect(windows[0]!.setBounds).toHaveBeenCalled();
    expect(manager.controlApproach({ action: 'cancel', reason: 'user-cancelled', target })).toBe(false);
    expect(manager.controlApproach({ action: 'confirm' })).toBe(false);
    expect(manager.controlApproach({ action: 'cancel', reason: 'user-cancelled' })).toBe(true);
    expect(eventsOf(windows[0]!.wc).at(-1)!.snapshot).toMatchObject({ phase: 'stopped' });
    const writes = windows[0]!.setBounds.mock.calls.length;
    clock.advance(1_000);
    expect(windows[0]!.setBounds.mock.calls.length).toBe(writes);
  });

  it('多义候选经 setApproachTarget 严格校验后进入事件；伪造可信字段整包拒绝', async () => {
    const { manager, windows } = createManager();
    await manager.open('haru');
    const candidate = {
      candidateId: 'c1', labelSummary: '按钮 A', confidence: 0.4,
      target: {
        ...target, targetId: 'ta', verificationState: 'needs_confirmation' as const, actionable: false,
        confidence: 0.4, expiresAt: 20_000,
        providerIdentity: { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button-a' },
        targetRect: {
          space: 'dipGlobal' as const, x: 700, y: 320, width: 80, height: 40,
          displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
        },
      },
    };
    expect(manager.setApproachTarget({
      action: 'set', target, roamingAllowed: false, candidates: [candidate],
    })).toBe(true);
    expect(eventsOf(windows[0]!.wc).at(-1)?.candidates).toHaveLength(1);
    expect(manager.getApproachEvent()?.candidates?.[0]?.candidateId).toBe('c1');
    expect(manager.setApproachTarget({
      action: 'set', target, roamingAllowed: false,
      candidates: [{ ...candidate, target: { ...candidate.target, verificationState: 'verified', actionable: true } }],
    })).toBe(false);
  });

  it('窗口关闭清理 approach 会话与事件，重开窗口不接收旧状态', async () => {
    const { manager, clock, windows } = createManager();
    await manager.open('haru');
    manager.setApproachTarget({ action: 'set', target, roamingAllowed: true });
    clock.advance(100);
    expect(manager.getApproachEvent()).not.toBeNull();
    await manager.close();
    expect(manager.getApproachEvent()).toBeNull();
    await manager.open('haru');
    const reopened = windows[1]!;
    expect(eventsOf(reopened.wc)).toHaveLength(0);
    expect(manager.getApproachEvent()).toBeNull();
    clock.advance(9_000);
    expect(reopened.setBounds).not.toHaveBeenCalled();
  });
});
