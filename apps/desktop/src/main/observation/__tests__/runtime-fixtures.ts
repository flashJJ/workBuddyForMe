import { vi } from 'vitest';
import type {
  ObservationAnalyzeRequest,
  ObservationSceneSummary,
} from '@wbfm/shared/schemas';
import type { ObservationFramePayload, ObservationRuntimeSettings } from '../contracts';
import { createObservationRuntime } from '../runtime';
import type { ObservationAnalyzeTransportResult } from '../transport';

export const FRAME: ObservationFramePayload = {
  imageBase64: 'aGVsbG8=',
  mimeType: 'image/png',
  width: 20,
  height: 10,
  sourceWidth: 40,
  sourceHeight: 20,
  originX: 0,
  originY: 0,
  scaleFactor: 0.5,
  displayId: '1',
  geometryVersion: 2,
};

export const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
export const FG_RECT = { x: 0, y: 0, width: 1200, height: 800 };

export function makeScene(summary = '用户在编辑器写文档'): ObservationSceneSummary {
  return {
    at: 1000,
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:abc12345',
    summary,
    salience: 'normal',
    sensitive: false,
    targets: [],
  };
}

export function okAnalysis(
  scene: ObservationSceneSummary = makeScene(),
): ObservationAnalyzeTransportResult {
  return {
    ok: true,
    response: {
      status: 'ok',
      scene,
      audit: {
        at: 1000,
        provider: 'observation',
        kind: 'screenshot',
        allowed: true,
        reason: 'scheduled',
        result: 'success',
      },
    },
  };
}

export function fakeTimers() {
  let nextId = 1;
  const pending = new Map<number, { cb: () => void; ms: number }>();
  return {
    timers: {
      setTimeout(cb: () => void, ms: number) {
        const id = nextId++;
        pending.set(id, { cb, ms });
        return id;
      },
      clearTimeout(id: unknown) {
        pending.delete(id as number);
      },
    },
    delays: () => [...pending.values()].map((item) => item.ms),
    count: () => pending.size,
    fire() {
      const entry = [...pending.entries()].at(-1);
      if (!entry) return;
      pending.delete(entry[0]);
      entry[1].cb();
    },
  };
}

export function fakeMonitor() {
  const listeners = new Map<string, () => void>();
  const state = { idle: 0 };
  return {
    on: (channel: string, listener: () => void) => void listeners.set(channel, listener),
    off: (channel: string) => void listeners.delete(channel),
    getSystemIdleTime: () => state.idle,
    emit: (channel: string) => listeners.get(channel)?.(),
    listeners,
    set idle(value: number) {
      state.idle = value;
    },
  };
}

export const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

type ForegroundProbeLike = {
  processName: string;
  rect: typeof FG_RECT;
  workAreaPhysical: typeof WORK_AREA;
};

export function setup() {
  const monitor = fakeMonitor();
  const timers = fakeTimers();
  let clock = 1000;
  const probeForeground = vi.fn(async (): Promise<ForegroundProbeLike | null> => ({
    processName: 'Code.exe',
    rect: FG_RECT,
    workAreaPhysical: WORK_AREA,
  }));
  const capture = vi.fn(async (): Promise<ObservationFramePayload> => FRAME);
  const analyze = vi.fn(async (_payload: ObservationAnalyzeRequest) => okAnalysis());
  const onScene = vi.fn();
  const onInvalidate = vi.fn();
  const onStatus = vi.fn();
  const runtime = createObservationRuntime({
    monitor,
    probeForeground,
    capture,
    analyze,
    timers: timers.timers,
    now: () => clock,
    onScene,
    onInvalidate,
    onStatus,
  });
  return {
    runtime,
    monitor,
    timers,
    probeForeground,
    capture,
    analyze,
    onScene,
    onInvalidate,
    onStatus,
    setClock: (value: number) => { clock = value; },
  };
}

export const ENABLED: ObservationRuntimeSettings = {
  enabled: true,
  petObservationIntervalSec: 300,
  petObservationScreenshot: true,
  petCloudVision: false,
};
