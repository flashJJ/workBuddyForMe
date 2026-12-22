/** 锚点记录/快照/滞后判定纯计算（批次 19 从 tracker-helpers.ts 外提，守 260 行预警） */
import { finite, type AnchorBudgetProposal, type DipRect } from '../window-anchor-types';
import type { AnchorCandidate } from '../window-anchor-geometry';
import type {
  WindowAnchorDetachReason,
  WindowAnchorIdentitySnapshot,
  WindowAnchorRecord,
  WindowAnchorSnapshot,
  WindowAnchorStatus,
  WindowAnchorTrackWindow,
} from './contracts';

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
