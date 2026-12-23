import { vi } from 'vitest';
import {
  ANCHOR_BUDGET_PROPOSAL,
  type AnchorBudgetProposal,
  type DipRect,
  type MonitorGeometry,
} from '../../window-anchor-types';
import type {
  WindowAnchorDetachReason,
  WindowAnchorObservation,
  WindowAnchorSnapshot,
  WindowAnchorTrackWindow,
} from '../contracts';
import { WindowAnchorTracker } from '../tracker';

export const PET_SIZE = { width: 200, height: 300 };
/** CI 容器 PID 可能恰为 2000；测试目标窗口 PID 必须避开当前进程，避免被 own-process 资格过滤拒绝。 */
export const TEST_WINDOW_PID = process.pid === 2000 ? 2001 : 2000;

export function makeObservation(
  overrides: Partial<WindowAnchorObservation> = {},
  identity: Partial<WindowAnchorObservation['identity']> = {},
): WindowAnchorObservation {
  return {
    identity: {
      hwnd: 7, pid: TEST_WINDOW_PID, threadId: 88, className: 'TestWindowClass', userData: 'abc123',
      ...identity,
    },
    rectDip: { x: 400, y: 600, width: 500, height: 400 },
    visible: true, minimized: false, cloaked: false, toolWindow: false,
    noActivate: false, layered: false,
    ...overrides,
  };
}

export function makeMonitor(
  overrides: Partial<MonitorGeometry> = {},
): MonitorGeometry {
  return {
    displayId: 'display-1', physicalOrigin: { x: 0, y: 0 }, dipOrigin: { x: 0, y: 0 },
    scaleFactor: 1.5, workAreaDip: { x: 0, y: 0, width: 1920, height: 1080 },
    geometryVersion: 1,
    ...overrides,
  };
}

export type WriteMode = 'normal' | 'ignore' | 'reject' | 'throw';

export interface TrackerHarness {
  tracker: WindowAnchorTracker;
  win: WindowAnchorTrackWindow;
  obs: WindowAnchorObservation | null;
  setObs: (next: WindowAnchorObservation | null) => void;
  monitor: MonitorGeometry | null;
  setMonitor: (next: MonitorGeometry | null) => void;
  setPetBounds: (next: DipRect) => void;
  petBounds: () => DipRect;
  setPetGeneration: (next: number) => void;
  setDestroyed: (next: boolean) => void;
  setWriteMode: (next: WriteMode) => void;
  writes: DipRect[];
  timerCallbacks: Array<() => void>;
  activeTimerCount: () => number;
  probeCalls: () => number;
  readRectCalls: () => number;
  now: () => number;
  advance: (ms: number) => void;
  tick: () => void;
  onSettle: ReturnType<typeof vi.fn>;
  states: WindowAnchorSnapshot[];
}

export function createTrackerHarness(options: {
  obs?: WindowAnchorObservation | null;
  monitor?: MonitorGeometry | null;
  initialPetBounds?: DipRect;
  budget?: Partial<AnchorBudgetProposal>;
  identityRecheckMs?: number;
  writeMode?: WriteMode;
  readRect?: (obs: WindowAnchorObservation | null) => DipRect | null;
} = {}): TrackerHarness {
  let now = 0;
  let petBounds: DipRect = options.initialPetBounds ?? { x: 430, y: 300, ...PET_SIZE };
  let destroyed = false;
  let generation = 1;
  let writeMode: WriteMode = options.writeMode ?? 'normal';
  let obs: WindowAnchorObservation | null = options.obs === undefined ? makeObservation() : options.obs;
  let monitor: MonitorGeometry | null = options.monitor === undefined ? makeMonitor() : options.monitor;
  let nextTimer = 1;
  const timers = new Map<number, () => void>();
  const timerCallbacks: Array<() => void> = [];
  const writes: DipRect[] = [];
  const states: WindowAnchorSnapshot[] = [];
  let probeCount = 0;
  let readRectCount = 0;
  const onSettle = vi.fn();
  const win: WindowAnchorTrackWindow = {
    isDestroyed: () => destroyed,
    getBounds: () => ({ ...petBounds }),
    setBounds: () => undefined,
    setPosition: () => undefined,
  };
  const tracker = new WindowAnchorTracker({
    probeWindow: () => {
      probeCount += 1;
      return obs ? JSON.parse(JSON.stringify(obs)) as WindowAnchorObservation : null;
    },
    readRect: () => {
      readRectCount += 1;
      if (options.readRect) return options.readRect(obs);
      return obs ? { ...obs.rectDip } : null;
    },
    resolveMonitor: () => (monitor ? { ...monitor, workAreaDip: { ...monitor.workAreaDip } } : null),
    getFixedSize: () => ({ ...PET_SIZE }),
    getOwnPid: () => 1000,
    getPetWindowGeneration: () => generation,
    budget: { ...ANCHOR_BUDGET_PROPOSAL, ...options.budget },
    ...(options.identityRecheckMs ? { identityRecheckMs: options.identityRecheckMs } : {}),
    now: () => now,
    setInterval: ((fn: () => void) => {
      const id = nextTimer++;
      timers.set(id, fn);
      timerCallbacks.push(fn);
      return id as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval,
    clearInterval: ((id: ReturnType<typeof setInterval>) => {
      timers.delete(id as unknown as number);
    }) as typeof clearInterval,
    beginMotion: () => 'motion-1',
    endMotion: vi.fn(),
    applyBounds: (_win, _movementId, bounds) => {
      if (writeMode === 'throw') throw new Error('setBounds failed');
      writes.push({ ...bounds });
      if (writeMode === 'normal') petBounds = { ...bounds };
      return writeMode !== 'reject';
    },
    onSettle,
    onStateChange: (snapshot) => {
      states.push(snapshot);
    },
    log: () => undefined,
  });
  return {
    tracker, win, obs, writes, timerCallbacks, onSettle, states,
    setObs: (next) => { obs = next; },
    monitor, setMonitor: (next) => { monitor = next; },
    setPetBounds: (next) => { petBounds = { ...next }; },
    petBounds: () => ({ ...petBounds }),
    setPetGeneration: (next) => { generation = next; },
    setDestroyed: (next) => { destroyed = next; },
    setWriteMode: (next) => { writeMode = next; },
    activeTimerCount: () => timers.size,
    probeCalls: () => probeCount,
    readRectCalls: () => readRectCount,
    now: () => now,
    advance: (ms) => { now += ms; },
    tick: () => {
      for (const fn of [...timers.values()]) fn();
    },
  };
}

export function attachTop(h: TrackerHarness, hwnd = 7): boolean {
  return h.tracker.attach({
    win: h.win,
    hwnd,
    edge: 'top',
    preferredOffsetDip: { x: h.petBounds().x - (h.obs?.rectDip.x ?? 400), y: 0 },
    petWindowGeneration: 1,
  });
}

export function attachEdge(
  h: TrackerHarness,
  edge: 'top' | 'left' | 'right',
  hwnd = 7,
): boolean {
  const rect = h.obs?.rectDip ?? { x: 400, y: 600, width: 500, height: 400 };
  const bounds = h.petBounds();
  const preferred = edge === 'top'
    ? { x: bounds.x - rect.x, y: 0 }
    : { x: 0, y: bounds.y - rect.y };
  return h.tracker.attach({
    win: h.win, hwnd, edge, preferredOffsetDip: preferred, petWindowGeneration: 1,
  });
}

export function reasonOf(h: TrackerHarness): WindowAnchorDetachReason | null {
  return h.tracker.getSnapshot().reason;
}
