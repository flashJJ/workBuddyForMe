import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn(), popup: vi.fn() } }));

import {
  PetWindowAnchorStateTracker,
  parsePetWindowAnchorStateEvent,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import {
  anchorEvents,
  sentCalls,
  setup,
  validEvent,
} from './anchor-state/pet-anchor-state-harness';

describe('v7.11 Task 3：PetManager 锚点状态广播、用户接管与生命周期', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-anchor-state-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('吸附后广播合法锚点事件；只向当前窗口代际发送（旧代际被拦截）', async () => {
    const h = setup(dir);
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    const events = anchorEvents(attached.pet.wc);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect(parsePetWindowAnchorStateEvent(event)).toEqual(event);
    expect(events.some((e) => e.status === 'attached')).toBe(true);
    expect(events.find((e) => e.status === 'attached')).toMatchObject({
      reason: null, edge: 'top', petWindowGeneration: 1, anchorGeneration: 1,
      // 真机修复：窗口尺寸变化改为底边中点锚定（旧 270×480 → 384×512 时 x 居中而非贴右），接触偏移随之变为 3
      contact: { offsetX: 3, offsetY: -512, contactToleranceDip: 8 },
    });
    expect(events.find((e) => e.status === 'attached')?.movementId).toMatch(/^sit-1-/);

    const internals = h.manager as unknown as {
      roaming: { sendWindowAnchorState(event: PetWindowAnchorStateEvent): void };
    };
    const before = sentCalls(attached.pet.wc).length;
    internals.roaming.sendWindowAnchorState(validEvent(0));
    internals.roaming.sendWindowAnchorState(validEvent(2));
    expect(sentCalls(attached.pet.wc).length).toBe(before);
    internals.roaming.sendWindowAnchorState(validEvent(1));
    expect(sentCalls(attached.pet.wc).length).toBe(before + 1);
  });

  it('附着期间每 500ms 心跳 attached，渲染层 1500ms stale 守卫不会误清空坐姿', async () => {
    const h = setup(dir);
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    const timer = attached.timer;
    expect(timer).not.toBeNull();
    const renderer = new PetWindowAnchorStateTracker();
    let seen = 0;
    let now = 0;
    const pump = () => {
      const events = anchorEvents(attached.pet.wc);
      for (; seen < events.length; seen += 1) renderer.apply(events[seen], now);
      return events;
    };
    pump();
    // 模拟 3.2s 的真实跟随 tick（50ms）：足以越过 1500ms stale 窗口多次。
    for (let i = 0; i < 64; i += 1) {
      h.advance(50);
      now += 50;
      timer!();
      pump();
      expect(renderer.read(now).status).toBe('attached');
    }
    const attachedEvents = pump().filter((e) => e.status === 'attached');
    expect(attachedEvents.length).toBeGreaterThanOrEqual(6);
    let maxGap = 0;
    for (let i = 1; i < attachedEvents.length; i += 1) {
      maxGap = Math.max(maxGap, attachedEvents[i]!.timestamp - attachedEvents[i - 1]!.timestamp);
    }
    expect(maxGap).toBeLessThanOrEqual(600);
    expect(renderer.read(now + 1000).status).toBe('attached');
  });

  it('急停：立即取消锚点跟随/转场并保留仲裁无活动请求，旧 timer 不再写入', async () => {
    const h = setup(dir);
    await h.manager.open('haru');
    const attached = h.attachCurrent();
    expect(h.timers.has(attached.timerId)).toBe(true);
    h.manager.emergencyStopRoaming();
    expect(h.timers.has(attached.timerId)).toBe(false);
    expect(h.manager.getMotionSnapshot().active).toBeNull();
    expect(anchorEvents(attached.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const stopped = attached.pet.currentBounds();
    attached.timer();
    expect(attached.pet.currentBounds()).toEqual(stopped);
  });

  it('关窗/重开：停止锚点、旧 timer 不写不发；新窗事件使用新代际且不泄漏给旧窗', async () => {
    const h = setup(dir);
    await h.manager.open('haru');
    const first = h.attachCurrent();
    const countBeforeClose = anchorEvents(first.pet.wc).length;
    await h.manager.close();
    expect(h.timers.size).toBe(0);
    const afterClose = anchorEvents(first.pet.wc);
    expect(afterClose.length).toBeGreaterThanOrEqual(countBeforeClose);
    expect(afterClose.at(-1)).toMatchObject({ status: 'detached', reason: 'stopped', petWindowGeneration: 1 });
    const boundsAfterClose = first.pet.currentBounds();
    const countAfterClose = afterClose.length;
    first.timer();
    expect(first.pet.currentBounds()).toEqual(boundsAfterClose);
    expect(anchorEvents(first.pet.wc).length).toBe(countAfterClose);

    await h.manager.open('haru');
    const second = h.attachCurrent();
    const secondEvents = anchorEvents(second.pet.wc);
    expect(secondEvents.length).toBeGreaterThan(0);
    expect(secondEvents.every((e) => parsePetWindowAnchorStateEvent(e) !== null)).toBe(true);
    // 关窗 resetAfterClose 已换代（+1），重开 attachWindow 再换代（+1）：代际从 1 升到 3
    expect(secondEvents.every((e) => e.petWindowGeneration === 3)).toBe(true);
    expect(secondEvents.some((e) => e.status === 'attached' && e.anchorGeneration === 2)).toBe(true);
    expect(anchorEvents(first.pet.wc).length).toBe(countAfterClose);
  });

  it('菜单/聚焦/私聊用户接管：立即停止锚点跟随并广播 detached，不留旧 timer 写入', async () => {
    const h = setup(dir);
    await h.manager.open('haru');

    const first = h.attachCurrent();
    expect(h.timers.has(first.timerId)).toBe(true);
    h.manager.requestMenu();
    expect(h.showContextMenu).toHaveBeenCalledTimes(1);
    expect(h.timers.has(first.timerId)).toBe(false);
    expect(anchorEvents(first.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const frozen = first.pet.currentBounds();
    first.timer();
    expect(first.pet.currentBounds()).toEqual(frozen);

    const second = h.attachCurrent();
    expect(h.timers.has(second.timerId)).toBe(true);
    h.getMenuActions()!.focusMain();
    expect(h.timers.has(second.timerId)).toBe(false);
    expect(h.main.focus).toHaveBeenCalled();
    expect(anchorEvents(second.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const secondStopped = second.pet.currentBounds();
    second.timer();
    expect(second.pet.currentBounds()).toEqual(secondStopped);

    const third = h.attachCurrent();
    expect(h.timers.has(third.timerId)).toBe(true);
    h.getMenuActions()!.requestChat('greet');
    expect(h.timers.has(third.timerId)).toBe(false);
    expect(h.main.webContents.send).toHaveBeenCalledWith('pet:chat-request', 'greet');
    expect(anchorEvents(third.pet.wc).at(-1)).toMatchObject({ status: 'detached', reason: 'stopped' });
    const thirdStopped = third.pet.currentBounds();
    third.timer();
    expect(third.pet.currentBounds()).toEqual(thirdStopped);
    expect(anchorEvents(third.pet.wc).every((e) => parsePetWindowAnchorStateEvent(e) !== null)).toBe(true);
  });
});
