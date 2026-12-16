import { describe, expect, it, vi } from 'vitest';
import { parsePetRoamingMotionEvent } from '@wbfm/shared/pet';
import { PetRoamingMotionEmitter } from './pet-roaming-motion-emitter';
import type { RoamSnapshot } from './pet-roaming-path';

function sweep(over: Partial<RoamSnapshot> = {}): RoamSnapshot {
  return {
    state: 'moving', movementId: 'roam-1', position: { x: 100, y: 500 }, home: { x: 100, y: 500 },
    path: [{ x: 100, y: 500 }, { x: 196, y: 500 }], targetIndex: 1, direction: 1, turns: 0,
    stopReason: null, pausedReason: null, distanceMovedDip: 0, writeCount: 1, speedDip: 76.28, ...over,
  };
}

const bounds = (x: number, y = 500) => ({ x, y, width: 271, height: 480 });

describe('v7.8 Task 5 主进程漫游移动事件发射（TR-5.1/5.2）', () => {
  it('实际速度取真实 bounds 差值；重复 start 合并为 walk；stop 带最后 movementId 且合法', () => {
    const send = vi.fn();
    let now = 1000;
    const emitter = new PetRoamingMotionEmitter({ send, now: () => now });
    const start = emitter.emit('start', sweep(), bounds(100), 7);
    expect(start).toMatchObject({
      kind: 'start', movementId: 'roam-1', windowGeneration: 7, actualSpeedDip: 0, targetSpeedDip: 76.28,
    });
    now += 34;
    const walk = emitter.emit('start', sweep(), bounds(102.6), 7);
    expect(walk?.kind).toBe('walk'); // 同 movementId 重复 start 合为 walk
    expect(walk?.actualSpeedDip).toBeCloseTo((2.6 / 34) * 1000, 1);
    expect(walk?.direction).toBe(1);
    now += 34;
    const stop = emitter.emit('stop', sweep({ state: 'stopped', movementId: null, direction: 1 }), bounds(102.6), 7);
    expect(stop).toMatchObject({ kind: 'stop', movementId: 'roam-1', actualSpeedDip: 0, targetSpeedDip: 0 });
    expect(parsePetRoamingMotionEvent(walk)).toEqual(walk);
    expect(parsePetRoamingMotionEvent(stop)).toEqual(stop);
  });

  it('反向位移方向为 -1；暂停事件 paused 且速度归零；reset 后旧 movementId 不串台', () => {
    const send = vi.fn();
    let now = 500;
    const emitter = new PetRoamingMotionEmitter({ send, now: () => now });
    emitter.emit('start', sweep(), bounds(200), 8);
    now += 40;
    const left = emitter.emit('walk', sweep({ direction: -1 }), bounds(197), 8);
    expect(left?.direction).toBe(-1);
    expect(left?.actualSpeedDip).toBeCloseTo(75, 1);
    now += 40;
    const paused = emitter.emit('stop', sweep({ state: 'paused' }), bounds(197), 8, true);
    expect(paused).toMatchObject({ paused: true, actualSpeedDip: 0, targetSpeedDip: 0 });
    emitter.reset();
    now += 40;
    const next = emitter.emit('start', sweep({ movementId: 'roam-2' }), bounds(197), 9);
    expect(next?.kind).toBe('start');
    expect(next?.movementId).toBe('roam-2');
    expect(next?.windowGeneration).toBe(9);
    expect(send).toHaveBeenCalledTimes(4);
  });
});
