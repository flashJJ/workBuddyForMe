/**
 * v7.11 Task 2：窗口身份复核（HWND + 类名/线程/PID/创建指纹短哈希）。
 * 只输出不透明哈希与稳定枚举原因；不落窗口标题/正文/路径。
 */
import { createHash } from 'node:crypto';
import {
  ANCHOR_MIN_LAYERED_ALPHA,
  evaluateWindowEligibility,
  finite,
  validDipRect,
  type DipRect,
  type MonitorGeometry,
  type PhysicalWindowSnapshot,
} from '../window-anchor-types';
import type {
  WindowAnchorDetachReason,
  WindowAnchorIdentitySnapshot,
  WindowAnchorObservation,
} from './contracts';

const SYNTHETIC_MONITOR: MonitorGeometry = {
  displayId: 'synthetic-dip',
  physicalOrigin: { x: 0, y: 0 },
  dipOrigin: { x: 0, y: 0 },
  scaleFactor: 1,
  workAreaDip: { x: -1e9, y: -1e9, width: 2e9, height: 2e9 },
  geometryVersion: 1,
};

export function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

export function identityFromObservation(obs: WindowAnchorObservation): WindowAnchorIdentitySnapshot {
  const { pid, threadId, className, userData } = obs.identity;
  const raw = `${pid}:${threadId}:${className}:${userData}`;
  return {
    pid,
    threadId,
    classHash: shortHash(className),
    userDataHash: shortHash(userData),
    tokenHash: shortHash(raw),
  };
}

/** 同一 HWND 若 PID/线程/类名/创建指纹任一变化，即视为句柄疑似复用。 */
export function sameAnchorIdentity(
  expected: WindowAnchorIdentitySnapshot,
  obs: WindowAnchorObservation | null,
): boolean {
  if (!expected || !obs || !obs.identity) return false;
  const next = identityFromObservation(obs);
  return (
    next.pid === expected.pid &&
    next.threadId === expected.threadId &&
    next.classHash === expected.classHash &&
    next.userDataHash === expected.userDataHash &&
    next.tokenHash === expected.tokenHash
  );
}

const REASON_BY_EXCLUSION: Record<string, WindowAnchorDetachReason> = {
  'not-visible': 'window-hidden',
  minimized: 'window-minimized',
  cloaked: 'window-cloaked',
  'tool-window': 'window-hidden',
  'no-activate': 'window-hidden',
  'own-process': 'window-hidden',
  'low-alpha': 'window-hidden',
  undersized: 'no-legal-bounds',
  'invalid-rect': 'rect-invalid',
  'identity-unverified': 'identity-unverified',
};

export type AnchorObservationEligibility =
  | { eligible: true; rectDip: DipRect }
  | { eligible: false; reason: WindowAnchorDetachReason };

/** 复用 Task 1 资格过滤（可见/最小化/cloaked/工具窗/自身/低透明/过小/异常矩形）。 */
export function evaluateAnchorObservation(
  obs: WindowAnchorObservation,
  context: { ownPid: number; minLayeredAlpha?: number },
): AnchorObservationEligibility {
  if (!obs || !obs.identity || !finite(obs.identity.hwnd) || obs.identity.hwnd <= 0) {
    return { eligible: false, reason: 'window-invalid' };
  }
  const rect = obs.rectDip;
  if (!validDipRect(rect)) return { eligible: false, reason: 'rect-invalid' };
  const snapshot: PhysicalWindowSnapshot = {
    hwnd: obs.identity.hwnd,
    pid: obs.identity.pid,
    visible: obs.visible,
    minimized: obs.minimized,
    cloaked: obs.cloaked,
    toolWindow: obs.toolWindow,
    noActivate: obs.noActivate,
    layered: obs.layered,
    ...(obs.layeredAlpha !== undefined ? { layeredAlpha: obs.layeredAlpha } : {}),
    ...(obs.processPath !== undefined ? { processPath: obs.processPath } : {}),
    dwmRect: {
      left: rect.x,
      top: rect.y,
      right: rect.x + rect.width,
      bottom: rect.y + rect.height,
    },
  };
  const result = evaluateWindowEligibility(snapshot, SYNTHETIC_MONITOR, {
    ownPid: context.ownPid,
    minLayeredAlpha: context.minLayeredAlpha ?? ANCHOR_MIN_LAYERED_ALPHA,
  });
  if (!result.eligible) {
    return { eligible: false, reason: REASON_BY_EXCLUSION[result.reason] ?? 'window-hidden' };
  }
  return { eligible: true, rectDip: { ...rect } };
}

export function sameMonitorGeometry(a: MonitorGeometry, b: MonitorGeometry): boolean {
  return (
    a.displayId === b.displayId &&
    a.scaleFactor === b.scaleFactor &&
    a.workAreaDip.x === b.workAreaDip.x &&
    a.workAreaDip.y === b.workAreaDip.y &&
    a.workAreaDip.width === b.workAreaDip.width &&
    a.workAreaDip.height === b.workAreaDip.height
  );
}

export function monitorKey(monitor: MonitorGeometry): string {
  const w = monitor.workAreaDip;
  return `${monitor.displayId}:${monitor.scaleFactor}:${w.x},${w.y},${w.width},${w.height}`;
}

export function boundsLag(actual: DipRect, target: DipRect): number {
  return Math.max(Math.abs(actual.x - target.x), Math.abs(actual.y - target.y));
}
