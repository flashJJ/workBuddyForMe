/** PetManager approach 测试夹具（批次 21 从 approach-manager.test.ts 外提，守 260 行预警） */
import { vi } from 'vitest';
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';

export const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 2, observedAt: 1,
  displays: [{
    displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
    workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1,
  }],
};
export const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
export const target: SpatialTarget = {
  targetId: 't1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
  },
  approachAnchor: null, observedAt: 0, expiresAt: 30_000,
};

export function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number; every?: number }>();
  const setIntervalFake = vi.fn((fn: () => void, interval?: number) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + (interval ?? 0), every: Math.max(1, interval ?? 1) });
    return id as unknown as ReturnType<typeof setInterval>;
  });
  const clearIntervalFake = vi.fn((id: ReturnType<typeof setInterval>) => {
    timers.delete(id as unknown as number);
  });
  const setTimeoutFake = vi.fn((fn: () => void, delay?: number) => {
    const id = ++seq;
    timers.set(id, { fn, at: now + (delay ?? 0) });
    return id as unknown as ReturnType<typeof setTimeout>;
  });
  const clearTimeoutFake = vi.fn((id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  });
  const advance = (ms: number) => {
    const end = now + ms;
    for (let guard = 0; guard < 100_000; guard += 1) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, timer] of timers) {
        if (timer.at <= end && timer.at < nextAt) { nextAt = timer.at; nextId = id; }
      }
      if (nextId === null) break;
      const timer = timers.get(nextId)!;
      now = Math.max(now, timer.at);
      if (timer.every) timer.at += timer.every;
      else timers.delete(nextId);
      timer.fn();
    }
    now = end;
  };
  return {
    now: () => now, advance,
    setInterval: setIntervalFake, clearInterval: clearIntervalFake,
    setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake,
  };
}
