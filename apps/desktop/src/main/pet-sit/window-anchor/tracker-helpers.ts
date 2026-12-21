/** v7.11 Task 2：锚点附着/跟随/快照纯计算（从 tracker 拆出，保证状态机文件 ≤300 行）。 */
import {
  finite,
  validDipRect,
  type AnchorBudgetProposal,
  type AnchorEdge,
  type DipRect,
  type MonitorGeometry,
} from '../window-anchor-types';
import {
  computeAnchorCandidates,
  resolveAnchorBounds,
  type AnchorCandidate,
} from '../window-anchor-geometry';
import {
  evaluateAnchorObservation,
  identityFromObservation,
  monitorKey,
  sameAnchorIdentity,
} from './identity';
import type {
  WindowAnchorCoordinateVersion,
  WindowAnchorDetachReason,
  WindowAnchorIdentitySnapshot,
  WindowAnchorObservation,
  WindowAnchorRecord,
  WindowAnchorSnapshot,
  WindowAnchorStatus,
  WindowAnchorTrackWindow,
} from './contracts';

export interface AttachPrepareContext {
  ownPid: number;
  size: { width: number; height: number };
  budget: AnchorBudgetProposal;
  monitorVersion: number;
  probeWindow: (hwnd: number) => WindowAnchorObservation | null;
  resolveMonitor: (rectDip: DipRect) => MonitorGeometry | null;
  exclusionZonesDip?: readonly DipRect[];
}

export type AttachPrepareResult =
  | {
      ok: true;
      observation: WindowAnchorObservation;
      identity: WindowAnchorIdentitySnapshot;
      candidate: AnchorCandidate;
      monitorKey: string;
    }
  | { ok: false; reason: WindowAnchorDetachReason };

export function prepareAnchorAttach(
  input: { hwnd: number; edge?: AnchorEdge; preferredOffsetDip?: { x: number; y: number } },
  context: AttachPrepareContext,
): AttachPrepareResult {
  if (!Number.isInteger(input.hwnd) || input.hwnd <= 0) {
    return { ok: false, reason: 'window-invalid' };
  }
  if (!validDipRect({ x: 0, y: 0, ...context.size })) {
    return { ok: false, reason: 'no-legal-bounds' };
  }
  const obs = context.probeWindow(input.hwnd);
  if (!obs) return { ok: false, reason: 'window-invalid' };
  if (!obs.identity || !obs.identity.pid || !obs.identity.threadId || !obs.identity.className) {
    return { ok: false, reason: 'identity-unverified' };
  }
  const eligibility = evaluateAnchorObservation(obs, { ownPid: context.ownPid });
  if (!eligibility.eligible) return { ok: false, reason: eligibility.reason };
  const monitor = context.resolveMonitor(eligibility.rectDip);
  if (!monitor) return { ok: false, reason: 'monitor-changed' };
  const candidates = computeAnchorCandidates({
    hwnd: input.hwnd,
    targetRectDip: eligibility.rectDip,
    petSize: { width: context.size.width, height: context.size.height },
    monitor,
    ...(input.preferredOffsetDip ? { preferredOffsetDip: input.preferredOffsetDip } : {}),
    ...(context.exclusionZonesDip ? { exclusionZonesDip: context.exclusionZonesDip } : {}),
    includeSideEdges: true,
    minTopSpaceDip: context.budget.minTopSpaceDip,
    contactToleranceDip: context.budget.contactToleranceDip,
    geometryVersion: context.monitorVersion,
  });
  const candidate = candidates.find((item) => item.edge === (input.edge ?? 'top'));
  if (!candidate) return { ok: false, reason: 'no-legal-bounds' };
  return {
    ok: true,
    observation: obs,
    identity: identityFromObservation(obs),
    candidate,
    monitorKey: monitorKey(monitor),
  };
}

export function recheckAnchorObservation(
  obs: WindowAnchorObservation | null,
  expectedIdentity: WindowAnchorIdentitySnapshot,
  ownPid: number,
): { ok: true } | { ok: false; reason: WindowAnchorDetachReason } {
  if (!obs) return { ok: false, reason: 'window-invalid' };
  if (!sameAnchorIdentity(expectedIdentity, obs)) {
    return { ok: false, reason: 'identity-unverified' };
  }
  const eligibility = evaluateAnchorObservation(obs, { ownPid });
  return eligibility.eligible ? { ok: true } : { ok: false, reason: eligibility.reason };
}

export interface TickTargetInput {
  candidate: AnchorCandidate;
  rect: DipRect;
  monitor: MonitorGeometry;
  currentMonitorKey: string;
  monitorVersion: number;
  fixedSize: { width: number; height: number };
  budget: AnchorBudgetProposal;
  exclusionZonesDip?: readonly DipRect[];
}

export type TickTargetResult =
  | {
      ok: true;
      target: DipRect;
      coordinateVersion: WindowAnchorCoordinateVersion;
      monitorChanged: boolean;
      nextMonitorKey: string;
      nextMonitorVersion: number;
    }
  | { ok: false; reason: WindowAnchorDetachReason };

export function resolveTickTarget(input: TickTargetInput): TickTargetResult {
  if (!validDipRect(input.rect) || !input.monitor) {
    return { ok: false, reason: 'rect-invalid' };
  }
  if (!validDipRect({ x: 0, y: 0, ...input.fixedSize })) {
    return { ok: false, reason: 'no-legal-bounds' };
  }
  const nextKey = monitorKey(input.monitor);
  const monitorChanged = nextKey !== input.currentMonitorKey;
  const nextVersion = monitorChanged ? input.monitorVersion + 1 : input.monitorVersion;
  const coordinateVersion: WindowAnchorCoordinateVersion = {
    displayId: input.monitor.displayId,
    scaleFactor: input.monitor.scaleFactor,
    geometryVersion: nextVersion,
  };
  const refreshed: AnchorCandidate = {
    ...input.candidate,
    petRectDip: {
      ...input.candidate.petRectDip,
      width: input.fixedSize.width,
      height: input.fixedSize.height,
    },
    coordinateVersion,
    contactToleranceDip: input.budget.contactToleranceDip,
  };
  const target = resolveAnchorBounds(refreshed, input.rect, input.monitor, {
    ...(input.exclusionZonesDip ? { exclusionZonesDip: input.exclusionZonesDip } : {}),
    minTopSpaceDip: input.budget.minTopSpaceDip,
  });
  if (!target) return { ok: false, reason: 'no-legal-bounds' };
  return { ok: true, target, coordinateVersion, monitorChanged, nextMonitorKey: nextKey, nextMonitorVersion: nextVersion };
}

export function diagnoseTickFailure(
  obs: WindowAnchorObservation | null,
  expectedIdentity: WindowAnchorIdentitySnapshot,
  ownPid: number,
  fallback: WindowAnchorDetachReason,
): WindowAnchorDetachReason {
  if (!obs) return 'window-invalid';
  const check = recheckAnchorObservation(obs, expectedIdentity, ownPid);
  return check.ok ? fallback : check.reason;
}

/** v7.11 Task 5：目标与上次写入完全一致时跳过冗余 setBounds（避免 20Hz 空转重排 GPU 合成）。 */
export function sameAnchorTarget(a: DipRect | null, b: DipRect): boolean {
  return Boolean(a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

/** 实际窗口已在目标位置（允许 OS 取整 ±2 DIP）时无需重写；超出则重写钉住规范尺寸。 */
export function isNearAnchorTarget(actual: DipRect | null, target: DipRect): boolean {
  if (!actual) return false;
  return Math.abs(actual.x - target.x) <= 0.5 && Math.abs(actual.y - target.y) <= 0.5 &&
    Math.abs(actual.width - target.width) <= 2 && Math.abs(actual.height - target.height) <= 2;
}

export function validateResumeObservation(
  obs: WindowAnchorObservation | null,
  expectedIdentity: WindowAnchorIdentitySnapshot,
  ownPid: number,
  resolveMonitor: (rectDip: DipRect) => MonitorGeometry | null,
): { ok: true; monitorKey: string } | { ok: false; reason: WindowAnchorDetachReason } {
  const check = recheckAnchorObservation(obs, expectedIdentity, ownPid);
  if (!check.ok) return check;
  const monitor = obs ? resolveMonitor(obs.rectDip) : null;
  if (!monitor) return { ok: false, reason: 'monitor-changed' };
  return { ok: true, monitorKey: monitorKey(monitor) };
}

export interface LagState {
  unsettledSince: number | null;
  lagSince: number | null;
}

export function evaluateLag(
  lag: number,
  state: LagState,
  budget: AnchorBudgetProposal,
  now: number,
): { state: LagState; detach?: WindowAnchorDetachReason; settled?: boolean } {
  if (lag <= budget.contactToleranceDip) {
    return { state: { unsettledSince: null, lagSince: null }, settled: true };
  }
  const unsettledSince = state.unsettledSince ?? now;
  const lagSince = lag > budget.lagThresholdDip ? state.lagSince ?? now : state.lagSince;
  if (lagSince !== null && now - lagSince >= budget.maxCatchUpMs) {
    return { state: { unsettledSince, lagSince }, detach: 'lag-exceeded' };
  }
  if (now - unsettledSince >= budget.maxCatchUpMs) {
    return { state: { unsettledSince, lagSince }, detach: 'catch-up-timeout' };
  }
  return { state: { unsettledSince, lagSince } };
}

export function createAnchorRecord(input: {
  anchorGeneration: number;
  petWindowGeneration: number;
  hwnd: number;
  identity: WindowAnchorIdentitySnapshot;
  candidate: AnchorCandidate;
  size: { width: number; height: number };
  attachedAt: number;
}): WindowAnchorRecord {
  return {
    anchorGeneration: input.anchorGeneration,
    petWindowGeneration: input.petWindowGeneration,
    hwnd: input.hwnd,
    identity: input.identity,
    edge: input.candidate.edge,
    offsetDip: { ...input.candidate.offsetDip },
    petSize: { width: input.size.width, height: input.size.height },
    contactSegment: { ...input.candidate.contactSegment },
    coordinateVersion: { ...input.candidate.coordinateVersion },
    attachedAt: input.attachedAt,
  };
}

export function safeWindowBounds(win: WindowAnchorTrackWindow): DipRect | null {
  try {
    const bounds = win.getBounds();
    return finite(bounds?.x) && finite(bounds?.y) && finite(bounds?.width) && finite(bounds?.height)
      ? { ...bounds } : null;
  } catch {
    return null;
  }
}

export function buildAnchorSnapshot(input: {
  status: WindowAnchorStatus;
  reason: WindowAnchorDetachReason | null;
  anchor: WindowAnchorRecord | null;
  anchorCounter: number;
  lastPetGeneration: number | null;
  movementId: string | null;
  retries: number;
  identityVerified: boolean;
  lastBounds: DipRect | null;
  lastTarget: DipRect | null;
}): WindowAnchorSnapshot {
  const anchor = input.anchor;
  return {
    status: input.status,
    reason: input.reason,
    anchorGeneration: anchor?.anchorGeneration ?? input.anchorCounter,
    petWindowGeneration: anchor?.petWindowGeneration ?? input.lastPetGeneration,
    hwnd: anchor?.hwnd ?? null,
    edge: anchor?.edge ?? null,
    offsetDip: anchor ? { ...anchor.offsetDip } : null,
    movementId: input.movementId,
    coordinateVersion: anchor ? { ...anchor.coordinateVersion } : null,
    retries: input.retries,
    identityVerified: input.identityVerified,
    lastBounds: input.lastBounds ? { ...input.lastBounds } : null,
    targetBounds: input.lastTarget ? { ...input.lastTarget } : null,
  };
}
