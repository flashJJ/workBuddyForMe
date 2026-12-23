import { describe, expect, it } from 'vitest';
import { attachEdge, attachTop, createTrackerHarness, makeMonitor, makeObservation, PET_SIZE, reasonOf, TEST_WINDOW_PID } from './test-harness';

describe('v7.11 Task 2：锚点生命周期跟随、缓存按需读取与跨 DPI（TR-2.1/TR-2.3）', () => {
  it('顶框附着：只按需读矩形，低频身份复核（500ms），不枚举窗口且快照无隐私内容', () => {
    const h = createTrackerHarness();
    expect(attachTop(h)).toBe(true);
    expect(h.tracker.getSnapshot()).toMatchObject({
      status: 'attached', reason: null, hwnd: 7, edge: 'top', petWindowGeneration: 1,
      offsetDip: { x: 30, y: -300 },
      coordinateVersion: { displayId: 'display-1', scaleFactor: 1.5, geometryVersion: 1 },
      identityVerified: true,
    });
    const serialized = JSON.stringify(h.tracker.getSnapshot());
    expect(serialized).not.toContain('TestWindowClass');
    expect(serialized).not.toContain('abc123');
    expect(serialized).not.toContain('title');
    expect(h.writes[0]).toEqual({ x: 430, y: 300, ...PET_SIZE });
    expect(h.onSettle).toHaveBeenCalledTimes(1);
    expect(h.probeCalls()).toBe(1);
    expect(h.readRectCalls()).toBe(1);

    for (let i = 0; i < 9; i += 1) {
      h.advance(50);
      h.tick();
    }
    // 450ms 内：每 tick 读矩形，但不做完整身份/状态探测
    expect(h.probeCalls()).toBe(1);
    expect(h.readRectCalls()).toBe(10);
    h.advance(50); // now=500 → 低频身份复核
    h.setObs(makeObservation({ rectDip: { x: 420, y: 640, width: 500, height: 400 } }));
    h.tick();
    expect(h.probeCalls()).toBe(2);
    expect(h.readRectCalls()).toBe(11);
    expect(h.tracker.isAttached()).toBe(true);
    expect(h.writes.at(-1)).toEqual({ x: 450, y: 340, ...PET_SIZE });
  });

  it('目标平移/缩放/监视器 DPI 变化：保持相对偏移与固定尺寸；顶部空间不足安全脱离', () => {
    const h = createTrackerHarness();
    expect(attachTop(h)).toBe(true);
    h.setObs(makeObservation({ rectDip: { x: 800, y: 700, width: 600, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.petBounds()).toEqual({ x: 830, y: 400, ...PET_SIZE });

    // 目标缩窄：偏移被夹回合法接触段
    h.setObs(makeObservation({ rectDip: { x: 800, y: 700, width: 120, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.petBounds()).toEqual({ x: 812, y: 400, ...PET_SIZE });
    expect(h.petBounds().width).toBe(PET_SIZE.width);
    expect(h.petBounds().height).toBe(PET_SIZE.height);

    // 跨 DPI：scaleFactor 变化只递增坐标版本，不重复减显示器原点，尺寸不变
    h.setMonitor(makeMonitor({ scaleFactor: 1.75, displayId: 'display-3' }));
    h.setObs(makeObservation({ rectDip: { x: 900, y: 720, width: 400, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.tracker.getSnapshot().coordinateVersion).toMatchObject({
      displayId: 'display-3', scaleFactor: 1.75, geometryVersion: 2,
    });
    expect(h.petBounds().width).toBe(PET_SIZE.width);
    expect(h.petBounds().height).toBe(PET_SIZE.height);

    // 目标上移导致顶部无合法空间 → 立即脱离且不再写
    const writesBefore = h.writes.length;
    h.setObs(makeObservation({ rectDip: { x: 900, y: 100, width: 400, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.tracker.isAttached()).toBe(false);
    expect(reasonOf(h)).toBe('no-legal-bounds');
    expect(h.writes.length).toBe(writesBefore);
    expect(h.activeTimerCount()).toBe(0);
  });

  it('左右侧边附着（首版坐顶框+靠边）与相对偏移保持', () => {
    const leftHarness = createTrackerHarness({
      initialPetBounds: { x: 200, y: 650, ...PET_SIZE },
    });
    expect(attachEdge(leftHarness, 'left')).toBe(true);
    expect(leftHarness.tracker.getSnapshot()).toMatchObject({ edge: 'left', offsetDip: { x: -200, y: 50 } });
    expect(leftHarness.petBounds()).toEqual({ x: 200, y: 650, ...PET_SIZE });
    leftHarness.setObs(makeObservation({ rectDip: { x: 420, y: 620, width: 500, height: 400 } }));
    leftHarness.advance(50);
    leftHarness.tick();
    expect(leftHarness.petBounds()).toEqual({ x: 220, y: 670, ...PET_SIZE });

    const rightHarness = createTrackerHarness({
      initialPetBounds: { x: 700, y: 650, ...PET_SIZE },
      obs: makeObservation({ rectDip: { x: 200, y: 600, width: 500, height: 400 } }),
    });
    expect(attachEdge(rightHarness, 'right')).toBe(true);
    expect(rightHarness.tracker.getSnapshot()).toMatchObject({ edge: 'right', offsetDip: { x: 500, y: 50 } });
    expect(rightHarness.petBounds()).toEqual({ x: 700, y: 650, ...PET_SIZE });
    rightHarness.setObs(makeObservation({ rectDip: { x: 180, y: 580, width: 500, height: 400 } }));
    rightHarness.advance(50);
    rightHarness.tick();
    expect(rightHarness.petBounds()).toEqual({ x: 680, y: 630, ...PET_SIZE });
  });

  it('暂停/恢复：暂停期间不写；恢复前重新校验身份与几何；非法附着拒绝', () => {
    const h = createTrackerHarness();
    expect(attachTop(h)).toBe(true);
    expect(h.tracker.pause('paused')).toBe(true);
    expect(h.tracker.isPaused()).toBe(true);
    expect(h.activeTimerCount()).toBe(0);
    const writes = h.writes.length;
    h.setObs(makeObservation({ rectDip: { x: 500, y: 650, width: 500, height: 400 } }));
    h.advance(50);
    expect(h.tracker.resume()).toBe(true);
    expect(h.tracker.isAttached()).toBe(true);
    h.tick();
    expect(h.writes.length).toBe(writes + 1);

    h.tracker.pause('paused');
    h.setObs(makeObservation({}, { hwnd: 7, className: 'ReusedClass' }));
    h.advance(1200);
    expect(h.tracker.resume()).toBe(false);
    expect(h.tracker.getSnapshot()).toMatchObject({ status: 'detached', reason: 'identity-unverified' });

    const bad = createTrackerHarness();
    expect(bad.tracker.attach({ win: bad.win, hwnd: 0, edge: 'top' })).toBe(false);
    expect(reasonOf(bad)).toBe('window-invalid');
    bad.setObs(null);
    expect(attachTop(bad)).toBe(false);
    expect(reasonOf(bad)).toBe('window-invalid');
  });

  it('100 次跨 DPI/负坐标移动与缩放往返：尺寸无单调增长，始终合法附着', () => {
    const h = createTrackerHarness({
      monitor: makeMonitor({
        displayId: 'display-neg', scaleFactor: 1.5,
        workAreaDip: { x: -1920, y: 0, width: 3840, height: 1200 },
      }),
    });
    expect(attachTop(h)).toBe(true);
    const sizes = new Set<string>();
    for (let i = 0; i < 100; i += 1) {
      const scale = i % 2 === 0 ? 1.75 : 1.5;
      const displayId = i % 3 === 0 ? 'display-neg' : 'display-main';
      const area = i % 3 === 0
        ? { x: -1920, y: 0, width: 3840, height: 1200 }
        : { x: 0, y: 0, width: 1920, height: 1080 };
      h.setMonitor(makeMonitor({ displayId, scaleFactor: scale, workAreaDip: area }));
      const targetX = area.x + 120 + ((i * 37) % Math.max(1, area.width - 520));
      const targetY = 620 + (i % 5) * 12;
      const targetW = 420 + (i % 4) * 20;
      h.setObs(makeObservation({
        rectDip: { x: targetX, y: targetY, width: targetW, height: 380 },
        identity: { hwnd: 7, pid: TEST_WINDOW_PID, threadId: 88, className: 'TestWindowClass', userData: 'abc123' },
      }));
      h.advance(50);
      h.tick();
      expect(h.tracker.isAttached()).toBe(true);
      const bounds = h.petBounds();
      expect(bounds.width).toBe(PET_SIZE.width);
      expect(bounds.height).toBe(PET_SIZE.height);
      expect(bounds.x).toBeGreaterThanOrEqual(area.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(area.x + area.width);
      expect(bounds.y).toBeGreaterThanOrEqual(area.y + 4);
      sizes.add(`${bounds.width}x${bounds.height}`);
    }
    expect([...sizes]).toEqual([`${PET_SIZE.width}x${PET_SIZE.height}`]);
  });

  it('目标未移动且实际已在位时跳过冗余写入；尺寸漂移或目标移动后重新写规范尺寸', () => {
    const h = createTrackerHarness();
    expect(attachTop(h)).toBe(true);
    const afterAttach = h.writes.length;
    for (let i = 0; i < 10; i += 1) { h.advance(50); h.tick(); }
    expect(h.writes.length).toBe(afterAttach);
    // OS 尺寸漂移超过 ±2 DIP 容差 → 重写钉住规范宽高
    h.setPetBounds({ ...h.petBounds(), width: PET_SIZE.width + 3 });
    h.advance(50);
    h.tick();
    expect(h.writes.length).toBe(afterAttach + 1);
    expect(h.petBounds().width).toBe(PET_SIZE.width);
    // 目标移动 → 立即重写跟随
    h.setObs(makeObservation({ rectDip: { x: 500, y: 640, width: 500, height: 400 } }));
    h.advance(50);
    h.tick();
    expect(h.writes.length).toBe(afterAttach + 2);
    expect(h.petBounds().y).toBe(340);
  });
});
