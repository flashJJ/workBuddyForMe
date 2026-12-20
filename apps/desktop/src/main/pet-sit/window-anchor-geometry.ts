/**
 * v7.11 Task 1：窗口锚点候选生成与落点重算（纯函数，无 Electron/FFI 依赖）。
 * 不写窗口、不注册监听；候选顺序 top → left → right，同一输入结果确定。
 */
import {
  ANCHOR_BUDGET_PROPOSAL,
  ANCHOR_CONTACT_MARGIN_DIP,
  ANCHOR_MIN_CONTACT_SPAN_DIP,
  finite,
  validDipRect,
  type AnchorEdge,
  type DipPoint,
  type DipRect,
  type MonitorGeometry,
} from './window-anchor-types';

export * from './window-anchor-types';

export interface AnchorCandidateInput {
  hwnd: number;
  targetRectDip: DipRect;
  petSize: { width: number; height: number };
  monitor: MonitorGeometry;
  preferredOffsetDip?: DipPoint;
  /** 排除区（DIP，全局坐标），例如系统标题栏按钮/不可点击区域。 */
  exclusionZonesDip?: readonly DipRect[];
  /** 是否计算靠边候选；默认 false（建议首版只坐顶框）。 */
  includeSideEdges?: boolean;
  minTopSpaceDip?: number;
  contactToleranceDip?: number;
  geometryVersion?: number;
}

export interface AnchorCandidate {
  hwnd: number;
  edge: AnchorEdge;
  /** 角色左上角相对目标左上角的 DIP 偏移。 */
  offsetDip: DipPoint;
  /** 目标边缘可用接触段（DIP 全局坐标，沿边轴）。 */
  contactSegment: { start: number; end: number };
  petRectDip: DipRect;
  contactToleranceDip: number;
  coordinateVersion: { displayId: string; scaleFactor: number; geometryVersion: number };
}

interface Interval { start: number; end: number; }

function subtractIntervals(base: Interval, cuts: readonly Interval[]): Interval[] {
  let pieces: Interval[] = [base];
  for (const cut of cuts) {
    const next: Interval[] = [];
    for (const piece of pieces) {
      if (cut.end <= piece.start || cut.start >= piece.end) {
        next.push(piece);
        continue;
      }
      if (cut.start > piece.start) next.push({ start: piece.start, end: cut.start });
      if (cut.end < piece.end) next.push({ start: cut.end, end: piece.end });
    }
    pieces = next;
  }
  return pieces.sort((a, b) => a.start - b.start);
}

function edgeCuts(edge: AnchorEdge, target: DipRect, zones: readonly DipRect[]): Interval[] {
  const cuts: Interval[] = [];
  for (const zone of zones) {
    if (!validDipRect(zone)) continue;
    if (edge === 'top') {
      if (zone.y <= target.y && target.y < zone.y + zone.height) {
        cuts.push({ start: zone.x, end: zone.x + zone.width });
      }
    } else {
      const edgeX = edge === 'left' ? target.x : target.x + target.width;
      if (zone.x <= edgeX && edgeX < zone.x + zone.width) {
        cuts.push({ start: zone.y, end: zone.y + zone.height });
      }
    }
  }
  return cuts;
}

interface Placement { segment: Interval; rect: DipRect; }

function placeAlongEdge(
  edge: AnchorEdge,
  target: DipRect,
  pet: { width: number; height: number },
  monitor: MonitorGeometry,
  zones: readonly DipRect[],
  preferredOffset: DipPoint | undefined,
  minTopSpace: number,
): Placement | null {
  const work = monitor.workAreaDip;
  const workRight = work.x + work.width;
  const workBottom = work.y + work.height;
  if (edge === 'top') {
    if (target.y - pet.height < work.y + minTopSpace) return null;
    const base = {
      start: Math.max(target.x + ANCHOR_CONTACT_MARGIN_DIP, work.x),
      end: Math.min(target.x + target.width - ANCHOR_CONTACT_MARGIN_DIP, workRight),
    };
    const desired = preferredOffset
      ? target.x + preferredOffset.x : target.x + (target.width - pet.width) / 2;
    for (const segment of subtractIntervals(base, edgeCuts('top', target, zones))) {
      if (segment.end - segment.start < ANCHOR_MIN_CONTACT_SPAN_DIP) continue;
      const lo = Math.max(segment.start - pet.width / 2, work.x);
      const hi = Math.min(segment.end - pet.width / 2, workRight - pet.width);
      if (lo > hi) continue;
      const x = Math.round(Math.min(hi, Math.max(lo, desired)));
      return {
        segment,
        rect: { x, y: target.y - pet.height, width: pet.width, height: pet.height },
      };
    }
    return null;
  }
  if (edge === 'left' && target.x - pet.width < work.x) return null;
  if (edge === 'right' && target.x + target.width + pet.width > workRight) return null;
  const base = {
    start: Math.max(target.y + ANCHOR_CONTACT_MARGIN_DIP, work.y),
    end: Math.min(target.y + target.height - ANCHOR_CONTACT_MARGIN_DIP, workBottom),
  };
  const desired = preferredOffset
    ? target.y + preferredOffset.y : target.y + (target.height - pet.height) / 2;
  for (const segment of subtractIntervals(base, edgeCuts(edge, target, zones))) {
    if (segment.end - segment.start < ANCHOR_MIN_CONTACT_SPAN_DIP) continue;
    const lo = Math.max(segment.start - pet.height / 2, work.y);
    const hi = Math.min(segment.end - pet.height / 2, workBottom - pet.height);
    if (lo > hi) continue;
    const y = Math.round(Math.min(hi, Math.max(lo, desired)));
    const x = edge === 'left' ? target.x - pet.width : target.x + target.width;
    return {
      segment,
      rect: { x, y, width: pet.width, height: pet.height },
    };
  }
  return null;
}

/** 生成合法锚点候选（顺序 top → left → right）；同一输入重复调用结果完全一致。 */
export function computeAnchorCandidates(input: AnchorCandidateInput): AnchorCandidate[] {
  if (!input || typeof input !== 'object' || !finite(input.hwnd)) return [];
  const target = input.targetRectDip;
  const pet = input.petSize;
  const monitor = input.monitor;
  if (!validDipRect(target) || !pet || !validDipRect({ x: 0, y: 0, ...pet })) return [];
  if (!monitor || !finite(monitor.scaleFactor) || monitor.scaleFactor <= 0 ||
      !validDipRect(monitor.workAreaDip) ||
      !finite(input.geometryVersion ?? monitor.geometryVersion)) {
    return [];
  }
  const minTopSpace = input.minTopSpaceDip ?? ANCHOR_BUDGET_PROPOSAL.minTopSpaceDip;
  const tolerance = input.contactToleranceDip ?? ANCHOR_BUDGET_PROPOSAL.contactToleranceDip;
  const zones = input.exclusionZonesDip ?? [];
  const coordinateVersion = {
    displayId: monitor.displayId,
    scaleFactor: monitor.scaleFactor,
    geometryVersion: input.geometryVersion ?? monitor.geometryVersion,
  };
  const edges: AnchorEdge[] = input.includeSideEdges ? ['top', 'left', 'right'] : ['top'];
  const candidates: AnchorCandidate[] = [];
  for (const edge of edges) {
    const placement = placeAlongEdge(edge, target, pet, monitor, zones, input.preferredOffsetDip, minTopSpace);
    if (!placement) continue;
    candidates.push({
      hwnd: input.hwnd,
      edge,
      offsetDip: { x: placement.rect.x - target.x, y: placement.rect.y - target.y },
      contactSegment: placement.segment,
      petRectDip: placement.rect,
      contactToleranceDip: tolerance,
      coordinateVersion,
    });
  }
  return candidates;
}

/** 目标移动/缩放后重算角色 DIP 落点；偏移越界时夹回合法接触段，无合法落点返回 null（安全脱离）。 */
export function resolveAnchorBounds(
  candidate: AnchorCandidate,
  targetRectDip: DipRect,
  monitor: MonitorGeometry,
  options: { exclusionZonesDip?: readonly DipRect[]; minTopSpaceDip?: number } = {},
): DipRect | null {
  if (!candidate || !validDipRect(targetRectDip) || !monitor ||
      !finite(monitor.scaleFactor) || monitor.scaleFactor <= 0 || !validDipRect(monitor.workAreaDip)) {
    return null;
  }
  const pet = { width: candidate.petRectDip.width, height: candidate.petRectDip.height };
  if (!validDipRect({ x: 0, y: 0, ...pet })) return null;
  const placement = placeAlongEdge(
    candidate.edge,
    targetRectDip,
    pet,
    monitor,
    options.exclusionZonesDip ?? [],
    candidate.offsetDip,
    options.minTopSpaceDip ?? ANCHOR_BUDGET_PROPOSAL.minTopSpaceDip,
  );
  return placement ? placement.rect : null;
}
