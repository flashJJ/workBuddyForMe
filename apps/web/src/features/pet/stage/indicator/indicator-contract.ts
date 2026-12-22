/**
 * v7.9 Task 6：目标指示的纯契约（门控、候选、会话键、视图解析）。
 * 无 React/定时器/窗口依赖；只读消费 approach 快照，不写桌面也不激活目标窗口。
 */
import type { ApproachPhase, ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import { spatialTargetSchema } from '@wbfm/shared/schemas';
import { PET_ATTENTION_MAX_TTL_MS, type PetSpatialContext } from '@wbfm/shared/pet';
import type { IndicatorGeometry, IndicatorLabelPlacement, IndicatorPromptPlacement } from './indicator-geometry';
import {
  evaluateIndicatorGate,
  INDICATOR_ACTIVE_PHASES,
  INDICATOR_LOW_CONFIDENCE,
  INDICATOR_MAX_CANDIDATES,
  type IndicatorGateDecision,
  type IndicatorGateInput,
  type IndicatorOrigin,
} from './indicator-gate';
import { INDICATOR_COPY, type IndicatorCopy } from './indicator-copy';

export {
  evaluateIndicatorGate,
  INDICATOR_LOW_CONFIDENCE,
  INDICATOR_MAX_CANDIDATES,
} from './indicator-gate';
export type { IndicatorGateDecision, IndicatorGateInput, IndicatorOrigin } from './indicator-gate';
export {
  INDICATOR_COPY,
  INDICATOR_COPY_KEYS,
  resolveIndicatorCopy,
} from './indicator-copy';
export type { IndicatorCopy, IndicatorCopyLookup } from './indicator-copy';

export type IndicatorInvalidationReason =
  | 'occluded'
  | 'window-closed'
  | 'scroll-gone'
  | 'user-clicked-elsewhere'
  | 'expired'
  | 'cancelled'
  | 'user-cancelled'
  | 'reselect'
  | 'quiet'
  | 'sleeping'
  | 'busy'
  | 'gate-blocked'
  | 'stale-generation'
  | 'unmounted';

export interface IndicatorCandidate {
  candidateId: string;
  labelSummary: string;
  confidence: number;
  target: SpatialTarget;
}

/** 运行时校验 typed 候选输入：丢弃非法/重复项，保留原顺序，绝不补造或自动补全。 */
export function normalizeIndicatorCandidates(raw: unknown): IndicatorCandidate[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: IndicatorCandidate[] = [];
  for (const item of raw) {
    if (result.length >= INDICATOR_MAX_CANDIDATES) break;
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    const candidateId = typeof candidate.candidateId === 'string' ? candidate.candidateId.trim() : '';
    if (!candidateId || candidateId.length > 120 || seen.has(candidateId)) continue;
    const labelSummary = typeof candidate.labelSummary === 'string'
      ? candidate.labelSummary.trim().slice(0, 80) : '';
    const confidence = candidate.confidence;
    if (!labelSummary) continue;
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) continue;
    const parsed = spatialTargetSchema.safeParse(candidate.target);
    if (!parsed.success) continue;
    seen.add(candidateId);
    result.push({ candidateId, labelSummary, confidence, target: parsed.data });
  }
  return result;
}

export interface TargetIndicatorView {
  sessionKey: string; generation: number; phase: ApproachPhase;
  targetId: string; observationGeneration: number; confidence: number;
  tone: 'confident' | 'uncertain'; requiresSelection: boolean; confirmDisabled: boolean;
  candidatesUnavailable: boolean;
  candidates: readonly IndicatorCandidate[]; selectedCandidateId: string | null;
  confirmed: boolean; promptVisible: boolean; expiresAt: number;
  rect: NonNullable<SpatialTarget['targetRect']>; copy: IndicatorCopy;
  promptTitle: string; promptHint: string; overlayLabel: string;
}

export interface IndicatorViewInput {
  snapshot: ApproachStateSnapshot | null | undefined; generation: number; now: number;
  gate?: IndicatorGateDecision | IndicatorGateInput | null; candidates?: unknown;
  selectedCandidateId?: string | null; confirmedSessionKey?: string | null;
  dismissedSessionKey?: string | null; copy?: IndicatorCopy;
}

export interface TargetIndicatorActionPayload {
  sessionKey: string; generation: number; targetId: string | null;
  observationGeneration: number | null; candidateId: string | null; reason?: string;
}
export interface TargetIndicatorActions {
  onConfirm?: (payload: TargetIndicatorActionPayload) => void | PromiseLike<unknown>;
  onReselect?: (payload: TargetIndicatorActionPayload) => void | PromiseLike<unknown>;
  onCancel?: (payload: TargetIndicatorActionPayload & { reason: string }) => void | PromiseLike<unknown>;
}
export interface UseTargetIndicatorOptions {
  snapshot: ApproachStateSnapshot | null | undefined; generation: number; now?: () => number;
  spatialContext?: PetSpatialContext | null; candidates?: unknown; origin?: IndicatorOrigin;
  gate?: Omit<IndicatorGateInput, 'origin'>; viewport?: { width: number; height: number };
  cancelOnOutsidePointer?: boolean; actions?: TargetIndicatorActions;
}
export interface TargetIndicatorController {
  view: TargetIndicatorView | null; geometry: IndicatorGeometry | null;
  promptPlacement: IndicatorPromptPlacement | null;
  labelPlacement: IndicatorLabelPlacement | null;
  selectedCandidateId: string | null;
  selectCandidate: (candidateId: string) => boolean; confirm: () => boolean; reselect: () => boolean;
  cancel: (reason?: string) => void; invalidate: (reason: IndicatorInvalidationReason) => void;
}

/** 会话键：session + epoch 绑定同一会话；事件 generation 只用于陈旧回调，不重置已确认/已取消状态。 */
export function deriveIndicatorSessionKey(
  snapshot: ApproachStateSnapshot | null | undefined,
  generation: number,
): string | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  if (typeof snapshot.sessionId !== 'string' || !snapshot.sessionId.trim()) return null;
  if (!INDICATOR_ACTIVE_PHASES.has(snapshot.phase)) return null;
  if (!Number.isSafeInteger(snapshot.epoch) || snapshot.epoch < 0) return null;
  if (!Number.isSafeInteger(generation) || generation < 0) return null;
  return `${snapshot.sessionId}:${snapshot.epoch}`;
}

/** 读取当前可显示目标；stale/unlocated/非法目标一律返回 null。 */
export function readIndicatorTarget(snapshot: ApproachStateSnapshot | null | undefined): SpatialTarget | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const parsed = spatialTargetSchema.safeParse(snapshot.target);
  if (!parsed.success) return null;
  if (parsed.data.verificationState === 'stale' || parsed.data.verificationState === 'unlocated') return null;
  return parsed.data;
}

/** 指示 TTL 与 attention 共用上限；过期后不可继续显示。 */
export function readIndicatorExpiresAt(snapshot: ApproachStateSnapshot | null | undefined): number | null {
  const target = readIndicatorTarget(snapshot);
  if (!target) return null;
  return Math.min(target.expiresAt, target.observedAt + PET_ATTENTION_MAX_TTL_MS);
}

function normalizeGate(gate: IndicatorViewInput['gate']): IndicatorGateDecision {
  if (gate && typeof gate === 'object' && typeof (gate as IndicatorGateDecision).allow === 'boolean') {
    const decision = gate as IndicatorGateDecision;
    return {
      allow: decision.allow,
      reason: typeof decision.reason === 'string' ? decision.reason : decision.allow ? 'allowed' : 'blocked',
      origin: decision.origin === 'user-request' ? 'user-request' : 'background',
    };
  }
  return evaluateIndicatorGate(gate as IndicatorGateInput | null | undefined);
}

/** 由 approach 快照派生可渲染指示视图；任何不确定/过期/门控/已取消均返回 null。 */
export function resolveTargetIndicatorView(input: IndicatorViewInput): TargetIndicatorView | null {
  if (!input || typeof input !== 'object') return null;
  if (!Number.isFinite(input.now) || input.now < 0) return null;
  const sessionKey = deriveIndicatorSessionKey(input.snapshot, input.generation);
  if (!sessionKey || !input.snapshot) return null;
  const gate = normalizeGate(input.gate);
  if (!gate.allow) return null;
  if (input.dismissedSessionKey === sessionKey) return null;

  const target = readIndicatorTarget(input.snapshot);
  if (!target) return null;
  const expiresAt = Math.min(target.expiresAt, target.observedAt + PET_ATTENTION_MAX_TTL_MS);
  if (expiresAt <= input.now) return null;
  const baseRect = target.targetRect;
  if (!baseRect || baseRect.space !== 'dipGlobal') return null;

  const candidates = normalizeIndicatorCandidates(input.candidates);
  const selected = typeof input.selectedCandidateId === 'string'
    ? candidates.find((candidate) => candidate.candidateId === input.selectedCandidateId) ?? null
    : null;
  const needsConfirmation = target.verificationState === 'needs_confirmation';
  // 需确认但候选为空：无法列候选时不允许确认单一不明目标，只允许重选/取消。
  const candidatesUnavailable = needsConfirmation && candidates.length === 0;
  const ambiguous = candidates.length > 1 || needsConfirmation;
  const lowConfidence = target.confidence < INDICATOR_LOW_CONFIDENCE;
  const uncertain = ambiguous || lowConfidence || target.verificationState === 'unverified';
  const tone: TargetIndicatorView['tone'] = uncertain ? 'uncertain' : 'confident';
  // 多候选必须显式选择其一，绝不自动选第一个；单候选仍需用户显式按确认，不自动选中。
  const requiresSelection = candidates.length > 1;
  const confirmDisabled = candidatesUnavailable || (requiresSelection && !selected);
  const confirmed = input.confirmedSessionKey === sessionKey;
  const rect = selected?.target.targetRect ?? baseRect;
  if (rect.space !== 'dipGlobal' || !(rect.width > 0 && rect.height > 0)) return null;

  const copy = input.copy ?? INDICATOR_COPY;
  const promptTitle = candidatesUnavailable
    ? copy.candidatesUnavailableTitle
    : candidates.length > 1
      ? copy.ambiguousPromptTitle
      : uncertain ? copy.uncertainPromptTitle : copy.promptTitle;
  const promptHint = candidatesUnavailable
    ? copy.candidatesUnavailableHint
    : uncertain ? copy.uncertainHint : '';

  return {
    sessionKey,
    generation: input.generation,
    phase: input.snapshot.phase,
    targetId: selected ? selected.target.targetId : target.targetId,
    observationGeneration: selected
      ? selected.target.observationGeneration
      : target.observationGeneration,
    confidence: selected ? selected.confidence : target.confidence,
    tone,
    requiresSelection,
    confirmDisabled,
    candidatesUnavailable,
    candidates,
    selectedCandidateId: selected ? selected.candidateId : null,
    confirmed,
    promptVisible: !confirmed &&
      (input.snapshot.phase === 'arrived' || input.snapshot.phase === 'indicating' || input.snapshot.phase === 'looking'),
    expiresAt,
    rect,
    copy,
    promptTitle,
    promptHint,
    overlayLabel: tone === 'uncertain' ? copy.uncertainOverlayLabel : copy.overlayLabel,
  };
}
