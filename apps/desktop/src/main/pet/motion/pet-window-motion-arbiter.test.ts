import { describe, expect, it, vi } from 'vitest';
import type { Rect } from '../pet-state';
import {
  PET_MOTION_MIN_INTERVAL_MS, PetWindowMotionArbiter,
} from './pet-window-motion-arbiter';

const AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };
const SIZE = { width: 271, height: 480 };

function createHarness(options: {
  throwOnWrite?: boolean; area?: Rect; size?: { width: number; height: number }; initial?: Rect;
} = {}) {
  const size = options.size ?? SIZE;
  const area = options.area ?? AREA;
  let now = 1000;
  let destroyed = false;
  let bounds: Rect = options.initial ?? { x: 100, y: 600, ...size };
  const timers = new Map<number, { fn: () => void; at: number }>();
  let nextTimer = 1;
  const writes: Rect[] = [];
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...bounds }),
    setBounds: (next: Rect) => {
      if (options.throwOnWrite) throw new Error('setBounds-failed');
      bounds = { ...next };
      writes.push({ ...next });
    },
  };
  let displayId = 'display-a';
  const arbiter = new PetWindowMotionArbiter({
    getFixedSize: () => size,
    getWorkArea: () => area,
    getDisplayId: () => displayId,
    now: () => now,
    setTimeout: ((fn: () => void, delay?: number) => {
      const id = nextTimer++;
      timers.set(id, { fn, at: now + (delay ?? 0) });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
      timers.delete(id as unknown as number);
    }) as typeof clearTimeout,
    log: () => undefined,
  });
  arbiter.setWindow(win, 3);
  const advance = (ms: number) => {
    now += ms;
    const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at);
    for (const [id, timer] of due) { timers.delete(id); timer.fn(); }
  };
  return {
    arbiter, win, writes, advance, setDestroyed: (v: boolean) => { destroyed = v; },
    setBounds: (next: Rect) => { bounds = { ...next }; },
    setDisplay: (next: string) => { displayId = next; },
    readBounds: () => ({ ...bounds }),
    timerCount: () => timers.size,
    now: () => now,
  };
}

describe('v7.8 Task 4 窗口移动仲裁者（TR-4.1/4.3）', () => {
  it('请求校验：代际/显示/非法字段拒绝；同 id 幂等；低优先级拒绝，高优先级抢占并回调 stop', () => {
    const h = createHarness();
    const stopRoam = vi.fn();
    h.arbiter.registerStopHandler('roam', stopRoam);
    expect(h.arbiter.begin({ movementId: 'drag-1', windowGeneration: 2, source: 'drag' }).reason).toBe('stale-generation');
    expect(h.arbiter.begin({ movementId: 'roam-1', windowGeneration: 3, source: 'roam', allowedDisplayId: 'display-b' }).reason)
      .toBe('display-mismatch');
    expect(h.arbiter.begin({ movementId: 'roam-2', windowGeneration: 3, source: 'roam', speedDip: -1 }).reason).toBe('invalid-speed');
    expect(h.arbiter.begin({ movementId: 'roam-3', windowGeneration: 3, source: 'roam', pathDip: [{ x: 1, y: NaN }] }).reason)
      .toBe('invalid-path');
    expect(h.arbiter.begin({ movementId: 'drag-2', windowGeneration: 3, source: 'drag' }).ok).toBe(true);
    const again = h.arbiter.begin({ movementId: 'drag-2', windowGeneration: 3, source: 'drag' });
    expect(again).toEqual({ ok: true, idempotent: true });
    expect(h.arbiter.begin({ movementId: 'drag-2', windowGeneration: 3, source: 'roam' }).reason).toBe('movement-id-conflict');
    expect(h.arbiter.begin({ movementId: 'roam-4', windowGeneration: 3, source: 'roam' }).reason).toBe('lower-priority');
    expect(h.arbiter.release('drag-2')).toBe(true);
    expect(h.arbiter.begin({ movementId: 'sit-1', windowGeneration: 3, source: 'sit' }).ok).toBe(true);
    expect(h.arbiter.begin({ movementId: 'roam-5', windowGeneration: 3, source: 'roam' }).reason).toBe('lower-priority');
    const drag = h.arbiter.begin({ movementId: 'drag-3', windowGeneration: 3, source: 'drag' });
    expect(drag.ok).toBe(true);
    expect(h.arbiter.begin({ movementId: 'roam-6', windowGeneration: 3, source: 'roam' }).ok).toBe(false);
    h.arbiter.release('drag-3');
    expect(h.arbiter.begin({ movementId: 'roam-7', windowGeneration: 3, source: 'roam' }).ok).toBe(true);
    const preempt = h.arbiter.begin({ movementId: 'task-1', windowGeneration: 3, source: 'task' });
    expect(preempt.ok).toBe(true);
    expect(stopRoam).toHaveBeenCalledWith('preempted');
    expect(h.arbiter.activeRequest()?.movementId).toBe('task-1');
  });

  it('写入规范化与 ≤30Hz 合并：固定尺寸/夹进工作区/整数；暂停拒绝；旧代际或全局停止后不可写', () => {
    const h = createHarness();
    expect(h.arbiter.begin({ movementId: 'roam-1', windowGeneration: 3, source: 'roam' }).ok).toBe(true);
    expect(h.arbiter.writeBounds(h.win, 'roam-1', { x: -100, y: 99999, width: 999, height: 10 })).toBe(true);
    expect(h.writes[0]).toEqual({ x: 8, y: 552, ...SIZE });
    h.advance(10);
    expect(h.arbiter.writeBounds(h.win, 'roam-1', { x: 500, y: 600, width: 999, height: 10 })).toBe(true);
    expect(h.writes).toHaveLength(1);
    expect(h.arbiter.snapshot()).toMatchObject({ coalescedWrites: 1, pendingWrite: true });
    h.advance(PET_MOTION_MIN_INTERVAL_MS - 11);
    expect(h.writes).toHaveLength(1);
    h.advance(1);
    expect(h.writes).toHaveLength(2);
    expect(h.writes[1]).toEqual({ x: 500, y: 552, ...SIZE });
    h.advance(34);
    expect(h.arbiter.writeBounds(h.win, 'roam-1', { x: 600.4, y: 601.6, width: 1, height: 1 })).toBe(true);
    expect(h.writes).toHaveLength(3);
    expect(h.writes[2]).toEqual({ x: 600, y: 552, ...SIZE });
    expect(h.arbiter.pause('menu')).toBe(true);
    expect(h.arbiter.writeBounds(h.win, 'roam-1', { x: 650, y: 600, ...SIZE })).toBe(false);
    expect(h.arbiter.resume()).toBe(true);
    h.advance(100);
    expect(h.arbiter.writeBounds(h.win, 'roam-1', { x: 650, y: 600, ...SIZE })).toBe(true);
    expect(h.arbiter.release('roam-1')).toBe(true);
    expect(h.arbiter.writeBounds(h.win, 'roam-1', { x: 700, y: 600, ...SIZE })).toBe(false);
    expect(h.arbiter.begin({ movementId: 'roam-2', windowGeneration: 3, source: 'roam' }).ok).toBe(true);
    h.setDestroyed(true);
    expect(h.arbiter.writeBounds(h.win, 'roam-2', { x: 700, y: 600, ...SIZE })).toBe(false);
    h.setDestroyed(false);
    expect(h.arbiter.stopAll('close')).toBe(true);
    expect(h.arbiter.writeBounds(h.win, 'roam-2', { x: 700, y: 600, ...SIZE })).toBe(false);
  });

  it('真机修复：带可见内容框内缩的漫游允许透明窗溢出屏幕，只按内容框夹紧工作区', () => {
    const h = createHarness();
    const insets = { left: 100, top: 60, right: 100, bottom: 10 };
    expect(h.arbiter.begin({ movementId: 'roam-insets', windowGeneration: 3, source: 'roam', contentInsets: insets }).ok).toBe(true);
    // 透明窗左侧越界 92dip，但可见内容框左缘 = -92 + 100 = 8（正好贴边）
    expect(h.arbiter.writeBounds(h.win, 'roam-insets', { x: -92, y: 562, ...SIZE })).toBe(true);
    expect(h.writes[0]).toEqual({ x: -92, y: 562, ...SIZE });
    h.advance(40);
    // 右侧：透明窗允许延伸到 1741（内容框右缘 = 1912），再往右被夹回 1741
    expect(h.arbiter.writeBounds(h.win, 'roam-insets', { x: 1800, y: 700, ...SIZE })).toBe(true);
    expect(h.writes[1]).toEqual({ x: 1741, y: 562, ...SIZE });
    // 非法内缩被请求校验拒绝
    expect(h.arbiter.begin({
      movementId: 'roam-bad', windowGeneration: 3, source: 'roam', contentInsets: { left: -1, top: 0, right: 0, bottom: 0 },
    }).reason).toBe('invalid-content-insets');
  });

  it('高频写入被合并到 ≤30Hz；写入异常安全停止不抛错；窗口更换停止旧请求', () => {
    const h = createHarness();
    expect(h.arbiter.begin({ movementId: 'task-1', windowGeneration: 3, source: 'task' }).ok).toBe(true);
    for (let i = 0; i < 60; i += 1) {
      h.arbiter.writeBounds(h.win, 'task-1', { x: 100 + i * 5, y: 600, ...SIZE });
      h.advance(16);
    }
    expect(h.writes.length).toBeLessThanOrEqual(30);
    expect(h.arbiter.snapshot().coalescedWrites).toBeGreaterThan(20);
    expect(h.writes.every((b) => b.width === SIZE.width && b.height === SIZE.height)).toBe(true);
    const broken = createHarness({ throwOnWrite: true });
    expect(broken.arbiter.begin({ movementId: 'drag-1', windowGeneration: 3, source: 'drag' }).ok).toBe(true);
    expect(broken.arbiter.writeBounds(broken.win, 'drag-1', { x: 100, y: 600, ...SIZE })).toBe(false);
    expect(broken.arbiter.snapshot()).toMatchObject({ writeErrors: 1, active: null });
    const other = createHarness();
    const stop = vi.fn();
    other.arbiter.registerStopHandler('sit', stop);
    expect(other.arbiter.begin({ movementId: 'sit-1', windowGeneration: 3, source: 'sit' }).ok).toBe(true);
    other.arbiter.setWindow(other.win, 4);
    expect(stop).toHaveBeenCalledWith('window-changed');
    expect(other.arbiter.activeRequest()).toBeNull();
    expect(other.arbiter.begin({ movementId: 'sit-2', windowGeneration: 3, source: 'sit' }).reason).toBe('stale-generation');
  });

  it('高 DPI 125%/150% 与负坐标显示器 fixture：固定尺寸不棘轮且不越界', () => {
    const area: Rect = { x: -1280, y: -400, width: 1920, height: 1080 };
    for (const scale of [1.25, 1.5]) {
      const size = { width: Math.round(271 * scale), height: Math.round(480 * scale) };
      const h = createHarness({ area, size, initial: { x: -1200, y: -350, ...size } });
      expect(h.arbiter.begin({ movementId: `roam-dpi-${scale}`, windowGeneration: 3, source: 'roam' }).ok).toBe(true);
      expect(h.arbiter.writeBounds(h.win, `roam-dpi-${scale}`, { x: -5000, y: 9999, width: 10, height: 10 })).toBe(true);
      h.advance(34);
      expect(h.arbiter.writeBounds(h.win, `roam-dpi-${scale}`, { x: 500, y: -500, width: 999, height: 999 })).toBe(true);
      expect(h.writes).toHaveLength(2);
      for (const write of h.writes) {
        expect(write.width).toBe(size.width);
        expect(write.height).toBe(size.height);
        expect(write.x).toBeGreaterThanOrEqual(area.x + 8);
        expect(write.x + write.width).toBeLessThanOrEqual(area.x + area.width - 8);
        expect(write.y).toBeGreaterThanOrEqual(area.y + 8);
        expect(write.y + write.height).toBeLessThanOrEqual(area.y + area.height - 8);
      }
    }
  });

  it('release 释放租约时落盘最后一次合并写入，不被 30Hz 节流吞掉', () => {
    const h = createHarness();
    expect(h.arbiter.begin({ movementId: 'drag-1', windowGeneration: 3, source: 'drag' }).ok).toBe(true);
    expect(h.arbiter.writeBounds(h.win, 'drag-1', { x: 100, y: 600, ...SIZE })).toBe(true);
    h.advance(10);
    expect(h.arbiter.writeBounds(h.win, 'drag-1', { x: 300, y: 600, ...SIZE })).toBe(true);
    expect(h.writes).toHaveLength(1);
    expect(h.arbiter.release('drag-1')).toBe(true);
    expect(h.writes).toHaveLength(2);
    expect(h.writes[1]).toEqual({ x: 300, y: 552, ...SIZE });
    expect(h.timerCount()).toBe(0);
  });

  it('v7.8 no-go 未 begin 时 writeBounds 拒绝且 setBounds=0；旧 movementId 不能释放/写入新移动', () => {
    const h = createHarness();
    expect(h.arbiter.writeBounds(h.win, 'roam-no-go', { x: 100, y: 600, ...SIZE })).toBe(false);
    expect(h.writes).toHaveLength(0);
    expect(h.arbiter.begin({ movementId: 'roam-a', windowGeneration: 3, source: 'roam' }).ok).toBe(true);
    expect(h.arbiter.release('roam-a')).toBe(true);
    expect(h.arbiter.begin({ movementId: 'roam-b', windowGeneration: 3, source: 'roam' }).ok).toBe(true);
    expect(h.arbiter.release('roam-a')).toBe(false);
    expect(h.arbiter.writeBounds(h.win, 'roam-a', { x: 120, y: 600, ...SIZE })).toBe(false);
    expect(h.writes).toHaveLength(0);
    expect(h.arbiter.activeRequest()?.movementId).toBe('roam-b');
    expect(h.arbiter.writeBounds(h.win, 'roam-b', { x: 140, y: 600, ...SIZE })).toBe(true);
    expect(h.writes).toEqual([{ x: 140, y: 552, ...SIZE }]);
  });
});
