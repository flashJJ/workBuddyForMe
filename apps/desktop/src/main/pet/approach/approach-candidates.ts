/**
 * v7.9 Task 6：主进程 approach 候选适配：先按共享 strict 契约解析，再按会话显示几何做
 * physicalGlobal→dipGlobal 规范化与身份/代际/TTL/bounds 一致性校验；任一非法整组丢弃。
 */
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import {
  parseApproachCandidates, validateApproachCandidates,
  type PetApproachCandidate, type PetSpatialContext,
} from '@wbfm/shared/pet';
import { normalizeApproachTarget } from './approach-context';

export function normalizeApproachSessionCandidates(
  raw: unknown,
  args: {
    target: SpatialTarget;
    ctx: PetSpatialContext;
    displayGeometry: DisplayGeometrySnapshot | null;
    now: number;
  },
): PetApproachCandidate[] {
  const parsed = parseApproachCandidates(raw);
  if (!parsed || parsed.length === 0) return [];
  const normalized = parsed.map((candidate) => ({
    ...candidate,
    target: normalizeApproachTarget(candidate.target, args.displayGeometry),
  }));
  const display = args.displayGeometry?.displays.find((candidate) =>
    candidate.displayId === args.ctx.displayId &&
    candidate.geometryVersion === args.ctx.geometryVersion &&
    candidate.scaleFactor === args.ctx.scaleFactor &&
    candidate.geometryVersion === args.displayGeometry?.geometryVersion);
  const validated = validateApproachCandidates(normalized, {
    target: args.target,
    display: {
      displayId: args.ctx.displayId, geometryVersion: args.ctx.geometryVersion,
      scaleFactor: args.ctx.scaleFactor,
    },
    now: args.now,
    displayBounds: display?.boundsDip ?? null,
  });
  return validated ?? [];
}
