import { describe, expect, it } from 'vitest';
import { attachTop, createTrackerHarness, makeMonitor, makeObservation, reasonOf } from './test-harness';

describe('v7.11 Task 2：故障注入/句柄复用/安全脱离与旧代际（TR-2.2/TR-2.3）', () => {
  it('同 HWND 句柄复用（类名/创建指纹/PID 变化）在低频复核时立即失效，过期写入为 0', () => {
    for (const changedIdentity of [
      { hwnd: 7, className: 'ReusedClass' },
      { hwnd: 7, userData: 'other' },
      { hwnd: 7, pid: 2001 },
      { hwnd: 7, threadId: 99 },
    ]) {
      const h = createTrackerHarness();
      expect(attachTop(h)).toBe(true);
      const before = h.writes.length;
      h.advance(500);
      h.setObs(makeObservation({ rectDip: { x: 600, y: 700, width: 500, height: 400 } }, changedIdentity));
      h.tick();
      expect(h.tracker.isAttached()).toBe(false);
      expect(reasonOf(h)).toBe('identity-unverified');
      expect(h.writes.length).toBe(before);
      expect(h.activeTimerCount()).toBe(0);
      h.advance(500);
      h.tick();
      expect(h.writes.length).toBe(before);
    }
  });

  it('最小化/cloaked/不可见/关闭/自身进程等在附着或复核时安全脱离', () => {
    const afterAttachCases: Array<[Partial<ReturnType<typeof makeObservation>>, string]> = [
      [{ minimized: true }, 'window-minimized'],
      [{ cloaked: true }, 'window-cloaked'],
      [{ visible: false }, 'window-hidden'],
      [{ layered: true, layeredAlpha: 120 }, 'window-hidden'],
    ];
    for (const [patch, expectedReason] of afterAttachCases) {
      const h = createTrackerHarness();
      expect(attachTop(h)).toBe(true);
      const before = h.writes.length;
      h.advance(500);
      h.setObs(makeObservation(patch));
      h.tick();
      expect(h.tracker.isAttached()).toBe(false);
      expect(reasonOf(h)).toBe(expectedReason);
      expect(h.writes.length).toBe(before);
    }
    // 关闭/无效句柄观测返回 null：身份复核失败按有界重试（500ms 一次），3 次后 window-invalid
    const closed = createTrackerHarness();
    expect(attachTop(closed)).toBe(true);
    const beforeClosed = closed.writes.length;
    closed.setObs(null);
    for (let i = 0; i < 3; i += 1) {
      closed.advance(500);
      closed.tick();
    }
    expect(closed.tracker.isAttached()).toBe(false);
    expect(reasonOf(closed)).toBe('window-invalid');
    expect(closed.writes.length).toBe(beforeClosed);
    const own = createTrackerHarness({ obs: makeObservation({}, { pid: 1000 }) });
    expect(attachTop(own)).toBe(false);
    expect(reasonOf(own)).toBe('window-hidden');
  });

  it('读取失败有界重试（maxRetries=2）：两次失败可恢复，第三次失败脱离且不写', () => {
    let hideRect = false;
    const h = createTrackerHarness({
      readRect: (obs) => (hideRect ? null : obs ? { ...obs.rectDip } : null),
    });
    expect(attachTop(h)).toBe(true);
    const before = h.writes.length;
    hideRect = true;
    h.advance(50);
    h.tick();
    expect(h.tracker.isAttached()).toBe(true);
    expect(h.tracker.getSnapshot().retries).toBe(1);
    h.advance(50);
    h.tick();
    expect(h.tracker.getSnapshot().retries).toBe(2);
    expect(h.writes.length).toBe(before);
    hideRect = false;
    h.setObs(makeObservation({ rectDip: { x: 420, y: 640, width: 500, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.tracker.isAttached()).toBe(true);
    expect(h.tracker.getSnapshot().retries).toBe(0);
    hideRect = true;
    for (let i = 0; i < 3; i += 1) {
      h.advance(50);
      h.tick();
    }
    expect(h.tracker.isAttached()).toBe(false);
    expect(reasonOf(h)).toBe('read-failed');
    const writesAfter = h.writes.length;
    h.advance(200);
    h.tick();
    expect(h.writes.length).toBe(writesAfter);
  });

  it('写失败（返回 false/抛错）立即安全脱离且不抛异常', () => {
    for (const mode of ['reject', 'throw'] as const) {
      const h = createTrackerHarness({ writeMode: mode });
      expect(attachTop(h)).toBe(false);
      expect(h.tracker.getSnapshot()).toMatchObject({ status: 'detached', reason: 'write-failed' });
      expect(h.activeTimerCount()).toBe(0);
    }
    const h = createTrackerHarness();
    expect(attachTop(h)).toBe(true);
    h.setWriteMode('reject');
    h.setObs(makeObservation({ rectDip: { x: 500, y: 650, width: 500, height: 400 } }));
    h.advance(50);
    expect(() => h.tick()).not.toThrow();
    expect(h.tracker.getSnapshot()).toMatchObject({ status: 'detached', reason: 'write-failed' });
  });

  it('实际位置持续落后：在冻结 maxCatchUpMs(500ms) 内停止追赶并进入 degraded', () => {
    const lagHarness = createTrackerHarness();
    expect(attachTop(lagHarness)).toBe(true);
    lagHarness.setWriteMode('ignore');
    lagHarness.setObs(makeObservation({ rectDip: { x: 400, y: 900, width: 500, height: 400 } }));
    for (let i = 0; i < 11; i += 1) {
      lagHarness.advance(50);
      lagHarness.tick();
    }
    expect(lagHarness.tracker.isAttached()).toBe(false);
    expect(reasonOf(lagHarness)).toBe('lag-exceeded');
    const writesAfter = lagHarness.writes.length;
    lagHarness.advance(500);
    lagHarness.tick();
    expect(lagHarness.writes.length).toBe(writesAfter);

    const smallLag = createTrackerHarness();
    expect(attachTop(smallLag)).toBe(true);
    smallLag.setWriteMode('ignore');
    smallLag.setObs(makeObservation({ rectDip: { x: 400, y: 620, width: 500, height: 400 } }));
    for (let i = 0; i < 11; i += 1) {
      smallLag.advance(50);
      smallLag.tick();
    }
    expect(smallLag.tracker.isAttached()).toBe(false);
    expect(reasonOf(smallLag)).toBe('catch-up-timeout');
  });

  it('显示移除/显示几何变化与旧代际：monitor null 脱离；窗口代际变化脱离；旧 timer 不能写新锚点', () => {
    const displayGone = createTrackerHarness();
    expect(attachTop(displayGone)).toBe(true);
    displayGone.setMonitor(null);
    displayGone.advance(50);
    displayGone.tick();
    expect(displayGone.tracker.getSnapshot()).toMatchObject({
      status: 'detached', reason: 'monitor-changed',
    });

    const genChanged = createTrackerHarness();
    expect(attachTop(genChanged)).toBe(true);
    genChanged.setPetGeneration(2);
    genChanged.advance(50);
    genChanged.tick();
    expect(genChanged.tracker.getSnapshot()).toMatchObject({
      status: 'detached', reason: 'window-generation-change',
    });

    const stale = createTrackerHarness();
    expect(attachTop(stale)).toBe(true);
    const oldCallback = stale.timerCallbacks[0]!;
    stale.tracker.stop();
    expect(stale.tracker.getSnapshot()).toMatchObject({ status: 'detached', reason: 'stopped' });
    stale.setObs(makeObservation({
      rectDip: { x: 420, y: 640, width: 500, height: 400 },
    }, { hwnd: 8 }));
    stale.setPetBounds({ x: 500, y: 300, width: 200, height: 300 });
    expect(stale.tracker.attach({
      win: stale.win, hwnd: 8, edge: 'top', preferredOffsetDip: { x: 80, y: 0 },
    })).toBe(true);
    const writesAfterAttach = stale.writes.length;
    oldCallback();
    expect(stale.writes.length).toBe(writesAfterAttach);
    expect(stale.tracker.getSnapshot()).toMatchObject({ status: 'attached', hwnd: 8 });

    const destroyed = createTrackerHarness();
    expect(attachTop(destroyed)).toBe(true);
    destroyed.setDestroyed(true);
    destroyed.advance(50);
    destroyed.tick();
    expect(destroyed.tracker.getSnapshot()).toMatchObject({
      status: 'detached', reason: 'window-closed',
    });
  });

  it('监视器缩放/原点变化但不失合法落点时更新坐标版本继续跟随', () => {
    const h = createTrackerHarness();
    expect(attachTop(h)).toBe(true);
    h.setMonitor(makeMonitor({
      scaleFactor: 1.75, displayId: 'display-2',
      workAreaDip: { x: -1707, y: 7, width: 1463, height: 914 },
    }));
    h.setObs(makeObservation({ rectDip: { x: -1200, y: 600, width: 500, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.tracker.isAttached()).toBe(true);
    expect(h.tracker.getSnapshot().coordinateVersion).toMatchObject({
      displayId: 'display-2', scaleFactor: 1.75, geometryVersion: 2,
    });
  });
});
