/**
 * v7.11 Task 2：依赖注入/测试折算与默认生产探测装配。
 * 测试可注入 listWindows（仅初始拖拽落点枚举）与显示区域函数，跟随 tick 使用合成观测而不触碰 Win32。
 */
import type { WindowEdge } from '../win32-windows';
import type { DipRect, MonitorGeometry } from '../window-anchor-types';
import { validDipRect } from '../window-anchor-types';
import type { WindowAnchorObservation } from './contracts';
import {
  readWindowAnchorObservation,
  readWindowAnchorRect,
  resolveScreenAnchorMonitor,
} from './win32-probe';

export interface AnchorFixtureSources {
  listWindows?: () => WindowEdge[];
  getWorkArea?: (bounds: DipRect) => DipRect | null;
  getDisplayBounds?: (bounds: DipRect) => DipRect | null;
  getDisplayId?: (bounds: DipRect) => string;
}

const FALLBACK_AREA: DipRect = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };

/** 仅用于测试/非生产注入：由 listWindows 结果构造稳定观测（包含合成身份，用于句柄复用单测）。 */
export function createFixtureAnchorProbe(sources: AnchorFixtureSources): {
  probeWindow: (hwnd: number) => WindowAnchorObservation | null;
  readRect: (hwnd: number) => DipRect | null;
} {
  let identitySalt = 0;
  const saltByHandle = new Map<number, string>();
  const probeWindow = (hwnd: number): WindowAnchorObservation | null => {
    const edge = (sources.listWindows ?? (() => []))().find((item) => item.handle === hwnd);
    if (!edge || !validDipRect(edge.rect)) return null;
    let salt = saltByHandle.get(hwnd);
    if (!salt) {
      salt = String(++identitySalt);
      saltByHandle.set(hwnd, salt);
    }
    return {
      identity: {
        hwnd,
        pid: 9000 + Number(salt),
        threadId: 100 + Number(salt),
        className: `fixture-window-${salt}`,
        userData: salt,
      },
      rectDip: { ...edge.rect },
      visible: true,
      minimized: false,
      cloaked: false,
      toolWindow: false,
      noActivate: false,
      layered: false,
    };
  };
  const readRect = (hwnd: number): DipRect | null => {
    const edge = (sources.listWindows ?? (() => []))().find((item) => item.handle === hwnd);
    return edge && validDipRect(edge.rect) ? { ...edge.rect } : null;
  };
  return { probeWindow, readRect };
}

/** 测试/注入显示几何折算；缺省工作区时给出足够大的合法区域，避免测试依赖真实桌面。 */
export function createFixtureAnchorMonitorResolver(
  sources: AnchorFixtureSources,
): (rectDip: DipRect) => MonitorGeometry | null {
  return (rectDip) => {
    if (!validDipRect(rectDip)) return null;
    const work = sources.getWorkArea?.(rectDip) ?? null;
    const display = sources.getDisplayBounds?.(rectDip) ?? null;
    const area = work && validDipRect(work) ? work : FALLBACK_AREA;
    const bounds = display && validDipRect(display) ? display : area;
    return {
      displayId: sources.getDisplayId?.(rectDip) ?? 'fixture-display',
      physicalOrigin: { x: 0, y: 0 },
      dipOrigin: { x: bounds.x, y: bounds.y },
      scaleFactor: 1,
      workAreaDip: { ...area },
      geometryVersion: 1,
    };
  };
}

export interface ResolvedAnchorProbeDeps {
  probeWindow: (hwnd: number) => WindowAnchorObservation | null;
  readRect: (hwnd: number) => DipRect | null;
  resolveMonitor: (rectDip: DipRect) => MonitorGeometry | null;
}

export function resolveAnchorProbeDeps(input: {
  probeWindow?: (hwnd: number) => WindowAnchorObservation | null;
  readWindowRect?: (hwnd: number) => DipRect | null;
  resolveMonitor?: (rectDip: DipRect) => MonitorGeometry | null;
  fixtures: AnchorFixtureSources;
}): ResolvedAnchorProbeDeps {
  const useFixture = !input.probeWindow && Boolean(input.fixtures.listWindows);
  if (useFixture) {
    const fixture = createFixtureAnchorProbe(input.fixtures);
    return {
      probeWindow: fixture.probeWindow,
      readRect: input.readWindowRect ?? fixture.readRect,
      resolveMonitor:
        input.resolveMonitor ?? createFixtureAnchorMonitorResolver(input.fixtures),
    };
  }
  const fixtureMonitor =
    input.fixtures.getWorkArea || input.fixtures.getDisplayBounds
      ? createFixtureAnchorMonitorResolver(input.fixtures)
      : null;
  return {
    probeWindow: input.probeWindow ?? readWindowAnchorObservation,
    readRect: input.readWindowRect ?? readWindowAnchorRect,
    resolveMonitor:
      input.resolveMonitor ?? (fixtureMonitor && input.fixtures.getWorkArea ? fixtureMonitor : resolveScreenAnchorMonitor),
  };
}
