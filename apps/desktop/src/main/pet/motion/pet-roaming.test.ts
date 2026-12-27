import { describe, expect, it, vi } from 'vitest';
import type { Rect } from '../pet-state';
import {
  buildBottomRoamPath, buildCrossDisplayRoamPath, clampRoamPoint, displayWorkAreasDip,
  PetRoamingController, type PetRoamingDeps,
} from './pet-roaming';

const SIZE = { width: 271, height: 480 };
const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };

function createHarness(overrides: Partial<PetRoamingDeps> = {}) {
  let now = 0;
  let tickFn: (() => void) | null = null;
  let timerSeq = 0;
  let destroyed = false;
  let area: Rect = { ...AREA };
  let displayId = 'display-a';
  let bounds: Rect = { x: 100, y: 500, ...SIZE };
  const writes: Rect[] = [];
  const timers = new Set<number>();
  const clearIntervalMock = vi.fn((id: ReturnType<typeof setInterval>) => { timers.delete(id as unknown as number); tickFn = null; });
  const setIntervalMock = vi.fn((fn: () => void) => {
    tickFn = fn;
    const id = ++timerSeq;
    timers.add(id);
    return id as unknown as ReturnType<typeof setInterval>;
  });
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...bounds }),
    setBounds: (next: Rect) => { bounds = { ...next }; writes.push({ ...next }); },
  };
  const beginMotion = vi.fn(() => 'roam-1');
  const endMotion = vi.fn();
  const onTurn = vi.fn();
  const onStep = vi.fn();
  const onReturned = vi.fn();
  const controller = new PetRoamingController({
    getFixedSize: () => SIZE,
    getWorkArea: () => area,
    getDisplayId: () => displayId,
    beginMotion, endMotion, onTurn, onStep, onReturned,
    setInterval: setIntervalMock as unknown as typeof setInterval,
    clearInterval: clearIntervalMock as unknown as typeof clearInterval,
    now: () => now,
    tickMs: 50,
    dwellMs: 100,
    speedDip: 1000,
    ...overrides,
  });
  return {
    controller, win, writes, beginMotion, endMotion, onTurn, onStep, onReturned,
    setInterval: setIntervalMock, clearInterval: clearIntervalMock,
    tick: () => tickFn?.(),
    hasTimer: () => tickFn !== null,
    advance: (ms: number) => { now += ms; },
    setDestroyed: (v: boolean) => { destroyed = v; },
    setArea: (next: Rect) => { area = next; },
    setDisplay: (next: string) => { displayId = next; },
    setBounds: (next: Rect) => { bounds = { ...next }; },
  };
}

describe('v7.8 Task 4 底部安全通道漫步（TR-4.2）', () => {
  it('路径与越界值规范化：底部安全通道、固定尺寸、有限整数与工作区夹紧', () => {
    const path = buildBottomRoamPath({ x: 100, y: 500, ...SIZE }, SIZE, AREA, 96);
    expect(path).toEqual([{ x: 52, y: 552 }, { x: 148, y: 552 }]);
    // 窗口已在右边缘时，请求跨度向左侧可用空间补足（不再是半程折返）
    expect(buildBottomRoamPath({ x: 1641, y: 500, ...SIZE }, SIZE, AREA, 360))
      .toEqual([{ x: 1281, y: 552 }, { x: 1641, y: 552 }]);
    expect(buildBottomRoamPath({ x: 100, y: 500, ...SIZE }, SIZE, { ...AREA, width: 250 }, 96)).toBeNull();
    expect(clampRoamPoint({ x: -100, y: 9999 }, SIZE, AREA)).toEqual({ x: 8, y: 552 });
    expect(clampRoamPoint({ x: 5000, y: -50 }, SIZE, AREA)).toEqual({ x: 1641, y: 8 });
    const h = createHarness();
    expect(h.controller.start(h.win, { pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }] })).toBe(true);
    expect(h.beginMotion).toHaveBeenCalledWith(h.win, expect.objectContaining({
      pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }], speedDip: 1000,
    }));
    expect(h.controller.snapshot()).toMatchObject({ state: 'moving', movementId: 'roam-1', turns: 0 });
  });

  it('真机修复：底部漫步边界按可见 VRM 内容框（内缩）定位，透明窗可溢出屏幕边缘', () => {
    const insets = { left: 100, top: 60, right: 100, bottom: 10 };
    const h = createHarness({ getContentInsets: () => insets });
    h.setBounds({ x: -70, y: 500, ...SIZE });
    expect(h.controller.start(h.win, { spanDip: 360, speedDip: 1000 })).toBe(true);
    const snap = h.controller.snapshot();
    // 内容框 71x410：左端内容左缘=8 → 窗口 x=8-100=-92（透明窗越界、可见身体贴边）；右端壁纸补足 360dip
    expect(snap.path).toEqual([{ x: -92, y: 562 }, { x: 268, y: 562 }]);
    // home 仍在原窗口位置；底距：窗口 y=562 → 内容底=562+60+410=1032=1040-8
    expect(snap.home).toEqual({ x: -70, y: 500 });
    h.tick();
    expect(h.writes[0]!.width).toBe(SIZE.width);
    expect(h.writes[0]!.height).toBe(SIZE.height);
  });

  it('真机修复：起步/折返转身动画完成前不移动窗口（turnDelayMs）', () => {
    const h = createHarness({ turnDelayMs: 700 });
    expect(h.controller.start(h.win, { spanDip: 360, speedDip: 1000 })).toBe(true);
    for (let i = 0; i < 14; i += 1) h.tick();
    expect(h.writes).toHaveLength(0);
    let guard = 0;
    while (h.onTurn.mock.calls.length === 0 && guard < 40) { h.tick(); guard += 1; }
    expect(h.onTurn).toHaveBeenCalledTimes(1);
    const afterTurn = h.writes.length;
    for (let i = 0; i < 14; i += 1) h.tick();
    expect(h.writes).toHaveLength(afterTurn);
    h.tick();
    expect(h.writes.length).toBe(afterTurn + 1);
  });

  it('真机修复：返航（到达折返上限）面向 home 且同样先转身再移动窗口', () => {
    const h = createHarness({ turnDelayMs: 700 });
    h.setBounds({ x: 150, y: 500, ...SIZE });
    expect(h.controller.start(h.win, {
      pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }], maxTurns: 1,
    })).toBe(true);
    for (let i = 0; i < 15; i += 1) h.tick();
    expect(h.writes.length).toBeGreaterThan(0);
    let guard = 0;
    while (h.controller.snapshot().state !== 'returning' && guard < 300) { h.tick(); guard += 1; }
    expect(h.controller.snapshot()).toMatchObject({ state: 'returning', direction: 1 });
    const atReturn = h.writes.length;
    for (let i = 0; i < 14; i += 1) h.tick();
    expect(h.writes.length).toBe(atReturn);
    h.tick();
    expect(h.writes.length).toBe(atReturn + 1);
    expect(h.writes.at(-1)!.x).toBeGreaterThan(h.writes[atReturn - 1]!.x);
  });

  it('跨屏路径覆盖三台显示器的合并工作区，且 controller/arbiter 不被单屏边界夹紧', () => {
    expect(displayWorkAreasDip([{
      scaleFactor: 2, boundsPhysical: { x: 0, y: 0, width: 3840, height: 2160 },
      workAreaPhysical: { x: 0, y: 0, width: 3840, height: 2080 },
      boundsDip: { x: 0, y: 0, width: 1920, height: 1080 },
    }])[0]).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
    const areas = [0, 1920, 3840].map((x) => ({ ...AREA, x }));
    const path = buildCrossDisplayRoamPath({ x: 2500, y: 500, ...SIZE }, SIZE, areas)!;
    expect(path[0]!.x).toBe(8); expect(path.at(-1)!.x).toBe(5760 - SIZE.width - 8);
    expect(path.length).toBe(6);
    // 不同高度的显示器按各自底部通道形成折线航点
    const mixed = buildCrossDisplayRoamPath({ x: 100, y: 500, ...SIZE }, SIZE, [
      { ...AREA, x: 0, height: 1040 }, { ...AREA, x: 1920, height: 866, y: 7 },
    ])!;
    expect(mixed.at(-1)!.y).toBe(7 + 866 - SIZE.height - 8);
    expect(mixed.length).toBeGreaterThanOrEqual(3);
    const h = createHarness();
    expect(h.controller.start(h.win, {
      pathDip: path, crossDisplay: true, allowedDisplayId: null, speedDip: 1000,
    })).toBe(true);
    for (let i = 0; i < 120; i += 1) h.tick();
    expect(Math.max(...h.writes.map((w) => w.x))).toBeGreaterThan(3000);
  });

  it('往返移动、端点停留 100ms 后转向并发出 turn 事件，全部写入固定尺寸', () => {
    const h = createHarness();
    expect(h.controller.start(h.win, { pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }] })).toBe(true);
    h.tick();
    expect(h.writes[0]).toEqual({ x: 150, y: 500, ...SIZE });
    h.tick();
    expect(h.writes[1]).toEqual({ x: 200, y: 500, ...SIZE });
    expect(h.controller.snapshot().state).toBe('dwelling');
    h.tick();
    expect(h.onTurn).not.toHaveBeenCalled();
    h.tick();
    expect(h.onTurn).toHaveBeenCalledWith(expect.objectContaining({
      type: 'turn', movementId: 'roam-1', direction: -1, endpoint: 'end', at: { x: 200, y: 500 },
    }));
    expect(h.controller.snapshot()).toMatchObject({ state: 'moving', direction: -1, turns: 1 });
    h.tick();
    expect(h.writes.at(-1)).toEqual({ x: 150, y: 500, ...SIZE });
    h.tick();
    expect(h.controller.snapshot().state).toBe('dwelling');
    expect(h.onStep).toHaveBeenCalled();
    expect(h.writes.every((w) => w.width === SIZE.width && w.height === SIZE.height)).toBe(true);
  });

  it('暂停/恢复：暂停清理定时器且不写入，恢复继续；安全归位回到 home 并回调', () => {
    const h = createHarness();
    expect(h.controller.start(h.win, { pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }] })).toBe(true);
    h.tick();
    expect(h.controller.pause('menu')).toBe(true);
    expect(h.hasTimer()).toBe(false);
    expect(h.clearInterval).toHaveBeenCalled();
    expect(h.controller.snapshot().state).toBe('paused');
    expect(h.controller.resume()).toBe(true);
    expect(h.hasTimer()).toBe(true);
    h.tick();
    expect(h.writes.at(-1)).toEqual({ x: 200, y: 500, ...SIZE });
    expect(h.controller.returnHome()).toBe(true);
    expect(h.controller.snapshot().state).toBe('returning');
    h.tick();
    h.tick();
    expect(h.controller.snapshot().state).toBe('idle');
    expect(h.writes.at(-1)).toEqual({ x: 100, y: 500, ...SIZE });
    expect(h.onReturned).toHaveBeenCalledTimes(1);
    expect(h.endMotion).toHaveBeenCalledWith('roam-1', 'returned');
    expect(h.hasTimer()).toBe(false);
  });

  it('v7.13 maxTurns 到点后不无限折返：安全回到 home 并 idle/returned 结束', () => {
    const h = createHarness();
    h.setBounds({ x: 150, y: 500, ...SIZE });
    expect(h.controller.start(h.win, {
      pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }], maxTurns: 1,
    })).toBe(true);
    h.tick();
    expect(h.controller.snapshot().state).toBe('dwelling');
    h.tick(); h.tick();
    expect(h.controller.snapshot()).toMatchObject({ state: 'moving', turns: 1, direction: -1 });
    h.tick();
    h.tick();
    expect(h.controller.snapshot().state).toBe('dwelling');
    h.tick(); h.tick();
    expect(h.controller.snapshot().state).toBe('returning');
    h.tick();
    expect(h.controller.snapshot()).toMatchObject({ state: 'idle', stopReason: 'returned' });
    expect(h.onReturned).toHaveBeenCalledTimes(1);
    expect(h.writes.at(-1)).toEqual({ x: 150, y: 500, ...SIZE });
  });

  it('显示/工作区变更、窗口销毁、写入被拒或失效参数 → 安全停止且不崩溃', () => {
    const area = createHarness();
    expect(area.controller.start(area.win, { pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }] })).toBe(true);
    area.setArea({ ...AREA, height: 1000 });
    area.tick();
    expect(area.controller.snapshot()).toMatchObject({ state: 'stopped', stopReason: 'display-changed' });
    expect(area.endMotion).toHaveBeenCalledWith('roam-1', 'display-changed');
    expect(area.hasTimer()).toBe(false);

    const display = createHarness();
    expect(display.controller.start(display.win, {
      pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }], allowedDisplayId: 'display-a',
    })).toBe(true);
    display.setDisplay('display-b');
    display.tick();
    expect(display.controller.snapshot()).toMatchObject({ state: 'stopped', stopReason: 'display-changed' });

    const destroyed = createHarness();
    expect(destroyed.controller.start(destroyed.win)).toBe(true);
    destroyed.setDestroyed(true);
    destroyed.tick();
    expect(destroyed.controller.snapshot()).toMatchObject({ state: 'stopped', stopReason: 'window-destroyed' });

    const rejected = createHarness({ writeBounds: () => false });
    expect(rejected.controller.start(rejected.win, { pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }] })).toBe(true);
    rejected.tick();
    expect(rejected.controller.snapshot()).toMatchObject({ state: 'stopped', stopReason: 'write-rejected' });

    const invalid = createHarness({ getDisplayId: () => 'display-a' });
    expect(invalid.controller.start(invalid.win, {
      pathDip: [{ x: 100, y: 500 }, { x: 200, y: 500 }], allowedDisplayId: 'display-b',
    })).toBe(false);
    expect(invalid.controller.start(invalid.win, { speedDip: 0 })).toBe(false);
    expect(invalid.controller.start(invalid.win, { pathDip: [{ x: 5, y: 5 }, { x: 5, y: 5 }] })).toBe(false);
  });
});
