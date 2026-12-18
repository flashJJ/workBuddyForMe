/**
 * v7.9 Task 6：多义候选的严格契约与校验（只读展示建议，绝不升级为可信/可移动目标）。
 * 候选目标必须 actionable=false、needs_confirmation、无 anchor、同窗口身份与代际、
 * 落在当前显示器 bounds 与 TTL 上限内；任一候选非法整组 fail-closed。
 */
import { z } from 'zod';
import {
  spatialTargetSchema,
  type SpatialTarget,
} from '../../schemas/media/spatial/target';
import {
  PET_ATTENTION_MAX_ABS_COORD,
  PET_ATTENTION_MAX_RECT_SIZE,
  PET_ATTENTION_MAX_TTL_MS,
} from '../attention-target';

export const APPROACH_MAX_CANDIDATES = 8;
export const APPROACH_CANDIDATE_ID_MAX = 120;
export const APPROACH_CANDIDATE_LABEL_MAX = 80;

export interface PetApproachCandidate {
  candidateId: string;
  labelSummary: string;
  confidence: number;
  target: SpatialTarget;
}

const candidateTargetSchema = spatialTargetSchema.superRefine((target, ctx) => {
  if (target.actionable !== false) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['actionable'],
      message: 'candidate target must not be actionable',
    });
  }
  if (target.verificationState !== 'needs_confirmation') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['verificationState'],
      message: 'candidate target must be needs_confirmation',
    });
  }
  if (target.approachAnchor !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['approachAnchor'],
      message: 'candidate target must not carry approachAnchor',
    });
  }
  if (target.targetRect === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['targetRect'],
      message: 'candidate target requires targetRect',
    });
  }
});

export const petApproachCandidateSchema = z
  .object({
    candidateId: z.string().trim().min(1).max(APPROACH_CANDIDATE_ID_MAX),
    labelSummary: z.string().trim().min(1).max(APPROACH_CANDIDATE_LABEL_MAX),
    confidence: z.number().finite().min(0).max(1),
    target: candidateTargetSchema,
  })
  .strict();

/** 结构化解析：上限 8、strict schema、重复 candidateId / target 身份整组拒绝；缺省为空。 */
export function parseApproachCandidates(raw: unknown): PetApproachCandidate[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > APPROACH_MAX_CANDIDATES) return null;
  const result: PetApproachCandidate[] = [];
  const ids = new Set<string>();
  const targetKeys = new Set<string>();
  for (const item of raw) {
    const parsed = petApproachCandidateSchema.safeParse(item);
    if (!parsed.success) return null;
    const candidate = parsed.data as PetApproachCandidate;
    const targetKey = `${candidate.target.targetId}:${candidate.target.observationGeneration}`;
    if (ids.has(candidate.candidateId) || targetKeys.has(targetKey)) return null;
    ids.add(candidate.candidateId);
    targetKeys.add(targetKey);
    result.push(candidate);
  }
  return result;
}

type ProviderIdentity = SpatialTarget['providerIdentity'];

/** 候选须与主目标属于同一窗口/观察会话身份（允许同窗口内不同 UIA 元素路径）。 */
export function sameApproachWindowIdentity(a: ProviderIdentity, b: ProviderIdentity): boolean {
  if (a.provider !== b.provider) return false;
  switch (a.provider) {
    case 'uia':
      return b.provider === 'uia' && a.windowHandle === b.windowHandle && a.processId === b.processId;
    case 'browser-dom':
      return b.provider === 'browser-dom' && a.runId === b.runId &&
        a.frameId === b.frameId && a.pageGeneration === b.pageGeneration;
    case 'shell':
      return b.provider === 'shell' && a.itemId === b.itemId && a.shellPathHash === b.shellPathHash;
    case 'screenshot-vlm':
      return b.provider === 'screenshot-vlm' && a.captureId === b.captureId &&
        a.imageGeneration === b.imageGeneration;
    case 'user-pick':
      return b.provider === 'user-pick' && a.pickId === b.pickId;
    default:
      return false;
  }
}

export interface ApproachCandidateDisplay {
  displayId: string;
  geometryVersion: number;
  scaleFactor: number;
}

export interface ApproachCandidateContext {
  target: SpatialTarget | null;
  display: ApproachCandidateDisplay;
  /** 提供时校验候选 TTL 未过期且剩余寿命不超过上限；事件契约解析无时钟时可缺省。 */
  now?: number;
  /** undefined 表示不校验 bounds（IPC 事件端）；null 表示缺显示几何，直接拒绝。 */
  displayBounds?: { x: number; y: number; width: number; height: number } | null;
}

/** 完整校验候选与主目标/会话显示/窗口身份/代际/TTL/bounds 一致；非法返回 null。 */
export function validateApproachCandidates(
  raw: unknown,
  context: ApproachCandidateContext,
): PetApproachCandidate[] | null {
  const parsed = parseApproachCandidates(raw);
  if (parsed === null) return null;
  if (parsed.length === 0) return [];
  if (!context || typeof context !== 'object') return null;
  const primary = spatialTargetSchema.safeParse(context.target);
  if (!primary.success) return null;
  const display = context.display;
  if (!display || typeof display.displayId !== 'string' || !display.displayId.trim() ||
      !Number.isInteger(display.geometryVersion) || display.geometryVersion < 0 ||
      typeof display.scaleFactor !== 'number' || !Number.isFinite(display.scaleFactor) ||
      display.scaleFactor <= 0) return null;
  if (context.now !== undefined &&
      (typeof context.now !== 'number' || !Number.isFinite(context.now) || context.now < 0)) return null;
  const bounds = context.displayBounds;
  for (const candidate of parsed) {
    const target = candidate.target;
    const rect = target.targetRect;
    if (!rect || rect.space !== 'dipGlobal') return null;
    if (rect.displayId !== display.displayId || rect.geometryVersion !== display.geometryVersion ||
        rect.scaleFactor !== display.scaleFactor) return null;
    if (!(rect.width > 0 && rect.height > 0)) return null;
    if (rect.width > PET_ATTENTION_MAX_RECT_SIZE || rect.height > PET_ATTENTION_MAX_RECT_SIZE) return null;
    if (Math.abs(rect.x) > PET_ATTENTION_MAX_ABS_COORD || Math.abs(rect.y) > PET_ATTENTION_MAX_ABS_COORD) return null;
    if (bounds !== undefined) {
      if (!bounds || rect.x < bounds.x || rect.y < bounds.y ||
          rect.x + rect.width > bounds.x + bounds.width ||
          rect.y + rect.height > bounds.y + bounds.height) return null;
    }
    if (!sameApproachWindowIdentity(primary.data.providerIdentity, target.providerIdentity)) return null;
    if (target.observationGeneration !== primary.data.observationGeneration) return null;
    if (target.expiresAt > primary.data.expiresAt) return null;
    const ttl = target.expiresAt - target.observedAt;
    if (!(ttl > 0) || ttl > PET_ATTENTION_MAX_TTL_MS) return null;
    if (context.now !== undefined &&
        (target.expiresAt <= context.now || target.expiresAt - context.now > PET_ATTENTION_MAX_TTL_MS)) {
      return null;
    }
  }
  return parsed;
}
