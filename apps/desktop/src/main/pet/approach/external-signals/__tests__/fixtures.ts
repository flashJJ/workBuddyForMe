import { vi } from 'vitest';
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent } from '@wbfm/shared/pet';
import type { ApproachTargetObservation } from '../../approach-reobserve';
import type { ApproachMouseHookEvent, ApproachMouseHookHandlers } from '..';

export const TARGET: SpatialTarget = {
  targetId: 't1',
  observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '10', processId: 42, uiaPath: 'RuntimeId:42.123' },
  kind: 'button',
  verificationState: 'verified',
  actionable: true,
  confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0,
  },
  approachAnchor: null,
  observedAt: 0,
  expiresAt: 30_000,
};

export function approachEvent(overrides: {
  phase?: PetApproachEvent['snapshot']['phase'];
  sessionId?: string | null;
  epoch?: number;
  target?: SpatialTarget | null;
  windowGeneration?: number;
} = {}): PetApproachEvent {
  const windowGeneration = overrides.windowGeneration ?? 3;
  const sessionId = overrides.sessionId === undefined ? 's1' : overrides.sessionId;
  const epoch = overrides.epoch ?? 1;
  return {
    windowGeneration,
    geometryVersion: 2,
    generation: 5,
    origin: 'user-request',
    display: { displayId: '1', geometryVersion: 2, scaleFactor: 1 },
    snapshot: {
      phase: overrides.phase ?? 'indicating',
      epoch,
      sessionId,
      activityId: 'a1',
      target: overrides.target === undefined ? TARGET : overrides.target,
      plan: null,
      indication: null,
      movementId: 'm1',
      windowGeneration,
      lastPosition: null,
      stopReason: null,
      intents: [],
    },
    decision: null,
  };
}

export function matchObservation(
  overrides: Partial<ApproachTargetObservation> = {},
): ApproachTargetObservation {
  return {
    available: true,
    targetId: TARGET.targetId,
    providerIdentity: TARGET.providerIdentity,
    observationGeneration: TARGET.observationGeneration,
    verificationState: 'verified',
    occlusion: 'visible',
    rect: TARGET.targetRect,
    display: { displayId: '1', geometryVersion: 2, scaleFactor: 1 },
    observedAt: 10,
    actionable: false,
    ...overrides,
  };
}

export function createFakeScheduler() {
  let nextId = 0;
  let lastDelay = 0;
  const timers = new Map<number, () => void>();
  const setTimeoutFn = ((fn: () => void, delay?: number) => {
    const id = ++nextId;
    lastDelay = delay ?? 0;
    timers.set(id, fn);
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  const clearTimeoutFn = ((timer: ReturnType<typeof setTimeout>) => {
    timers.delete(timer as unknown as number);
  }) as unknown as typeof clearTimeout;
  return {
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    lastDelay: () => lastDelay,
    pendingCount: () => timers.size,
    runNext(): boolean {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, fn] = first.value;
      timers.delete(id);
      fn();
      return true;
    },
  };
}

export function createFakeHook() {
  const handlers: ApproachMouseHookHandlers[] = [];
  let stopCount = 0;
  const factory = vi.fn((handler: ApproachMouseHookHandlers) => {
    handlers.push(handler);
    return { stop: vi.fn(() => { stopCount += 1; }) };
  });
  return {
    factory,
    all: handlers,
    stopCount: () => stopCount,
    emit(event: ApproachMouseHookEvent) {
      handlers[handlers.length - 1]?.onEvent(event);
    },
    emitAt(index: number, event: ApproachMouseHookEvent) {
      handlers[index]?.onEvent(event);
    },
  };
}

export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}
