import { describe, expect, it } from 'vitest';
import {
  PetRoamingMotionTracker, parsePetRoamingMotionEvent, PET_ROAMING_MOTION_STALE_MS,
  PET_ROAMING_MOTION_TURN_HOLD_MS,
  type PetRoamingMotionEvent,
} from './roaming-motion';

const base = (over: Partial<PetRoamingMotionEvent> = {}): PetRoamingMotionEvent => ({
  kind: 'walk', movementId: 'roam-1', windowGeneration: 2, direction: 1,
  actualSpeedDip: 76, targetSpeedDip: 76, timestamp: 1000,
  bounds: { x: 100, y: 500, width: 271, height: 480 }, ...over,
});

describe('v7.8 Task 5 漫游移动契约（TR-5.1/5.2）', () => {
  it('schema 严格拒绝未知状态/非法速度/方向/generation/时间戳/越界 bounds', () => {
    expect(parsePetRoamingMotionEvent(base())).toEqual(base());
    expect(parsePetRoamingMotionEvent({ ...base(), kind: 'fly' })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), actualSpeedDip: -1 })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), targetSpeedDip: 9999 })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), direction: 2 })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), windowGeneration: -1 })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), windowGeneration: 1.5 })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), timestamp: Number.NaN })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), bounds: { x: 0, y: 0, width: 0, height: 10 } })).toBeNull();
    expect(parsePetRoamingMotionEvent({ ...base(), paused: 'yes' })).toBeNull();
    expect(parsePetRoamingMotionEvent(null)).toBeNull();
  });

  it('同 movementId 的 start/walk/stop 幂等；旧 generation / 旧 movementId 不影响新状态；实际速度决定 moving', () => {
    const tracker = new PetRoamingMotionTracker({ generation: 2 });
    expect(tracker.apply(base({ kind: 'start' }), 100)).toBe(true);
    expect(tracker.apply(base({ kind: 'start' }), 110)).toBe(true);
    expect(tracker.current).toMatchObject({
      active: true, moving: true, kind: 'walk', movementId: 'roam-1', direction: 1,
    });
    expect(tracker.apply(base({ kind: 'walk', actualSpeedDip: 0, targetSpeedDip: 76 }), 120)).toBe(true);
    expect(tracker.current.moving).toBe(false); // 只信目标速度不拉起步态
    expect(tracker.apply(base({ kind: 'walk', actualSpeedDip: 70, targetSpeedDip: 70 }), 130)).toBe(true);
    expect(tracker.current.moving).toBe(true);
    expect(tracker.apply(base({ kind: 'stop', actualSpeedDip: 0, targetSpeedDip: 0, direction: 0 }), 140)).toBe(true);
    expect(tracker.current).toMatchObject({ active: false, moving: false, movementId: 'roam-1' });
    expect(tracker.apply(base({ kind: 'stop', actualSpeedDip: 0, targetSpeedDip: 0, direction: 0 }), 150)).toBe(true);
    expect(tracker.current.moving).toBe(false);

    tracker.apply(base({ kind: 'start', movementId: 'roam-2' }), 160);
    expect(tracker.apply(base({ kind: 'walk', movementId: 'roam-1', actualSpeedDip: 90, targetSpeedDip: 90 }), 170)).toBe(false);
    expect(tracker.apply(base({ kind: 'stop', movementId: 'roam-1', actualSpeedDip: 0, targetSpeedDip: 0 }), 180)).toBe(false);
    expect(tracker.current.movementId).toBe('roam-2');
    expect(tracker.apply(base({ kind: 'walk', movementId: 'roam-2', windowGeneration: 1 }), 190)).toBe(false);
    expect(tracker.current.movementId).toBe('roam-2');
    expect(tracker.apply(base({ kind: 'start', movementId: 'roam-3', windowGeneration: 3 }), 200)).toBe(true);
    expect(tracker.current.windowGeneration).toBe(3);
  });

  it('暂停/超时未更新在 300ms 内安全归 idle；方向为 0 不视为移动', () => {
    const tracker = new PetRoamingMotionTracker();
    tracker.apply(base({ kind: 'start' }), 1000);
    expect(tracker.apply(base({ kind: 'walk', paused: true }), 1050)).toBe(true);
    expect(tracker.current).toMatchObject({ active: false, moving: false, paused: true });
    tracker.apply(base({ kind: 'walk', direction: 0, actualSpeedDip: 60, targetSpeedDip: 60 }), 1100);
    expect(tracker.current.moving).toBe(false);
    tracker.apply(base({ kind: 'walk' }), 1200);
    expect(tracker.read(1200 + PET_ROAMING_MOTION_STALE_MS).moving).toBe(true);
    expect(tracker.read(1200 + PET_ROAMING_MOTION_STALE_MS + 1)).toMatchObject({ active: false, moving: false });
    expect(PET_ROAMING_MOTION_STALE_MS).toBeLessThan(300);
  });

  it('真机修复：start/turn 预转身在窗口未动时保持 turning，转身窗口内不提前归 idle', () => {
    const tracker = new PetRoamingMotionTracker({ generation: 1 });
    const start = base({ kind: 'start', movementId: 'roam-turn-1', actualSpeedDip: 0, targetSpeedDip: 140 });
    expect(tracker.apply(start, 100)).toBe(true);
    expect(tracker.current).toMatchObject({ active: true, moving: false, turning: true, direction: 1 });
    // 转身等待 700ms 内没有 walk 事件：仍保持 turning 供渲染层播完转身
    expect(tracker.read(800)).toMatchObject({ active: true, turning: true });
    // 实测位移到达后切换为 moving，turning 结束
    expect(tracker.apply(base({
      kind: 'walk', movementId: 'roam-turn-1', actualSpeedDip: 140, targetSpeedDip: 140,
    }), 820)).toBe(true);
    expect(tracker.current).toMatchObject({ moving: true, kind: 'walk' });
    expect(tracker.current.turning).not.toBe(true);
    // 折返 turn 事件同样先 turning 并立即切方向；无位移延续不丢 turning
    expect(tracker.apply(base({
      kind: 'turn', movementId: 'roam-turn-1', direction: -1, actualSpeedDip: 0, targetSpeedDip: 140,
    }), 900)).toBe(true);
    expect(tracker.current).toMatchObject({ turning: true, direction: -1, moving: false });
    expect(tracker.apply(base({
      kind: 'walk', movementId: 'roam-turn-1', direction: -1, actualSpeedDip: 0, targetSpeedDip: 140,
    }), 950)).toBe(true);
    expect(tracker.current.turning).toBe(true);
    // 超过转身保持窗口仍无实测位移：安全归 idle
    expect(tracker.read(950 + PET_ROAMING_MOTION_TURN_HOLD_MS + 1)).toMatchObject({
      active: false, moving: false,
    });
  });
});
