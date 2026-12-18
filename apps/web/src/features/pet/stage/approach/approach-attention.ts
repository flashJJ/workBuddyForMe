/**
 * v7.9 Task 5：ApproachController 状态 → 现有 AttentionTarget 契约的纯适配。
 * 只生成只读 gaze 注意力（dipGlobal screen-rect），不推导 focus/speaker/speech，
 * 不写窗口也不调用桌面激活能力；无法映射/过期/几何不匹配/旧代际一律返回 null。
 */
import type {
  ApproachCorrelation,
  ApproachStateSnapshot,
  AttentionTarget,
  SpatialTarget,
} from '@wbfm/shared/schemas';
import { attentionTargetSchema, spatialTargetSchema } from '@wbfm/shared/schemas';
import {
  PET_ATTENTION_MAX_ABS_COORD,
  PET_ATTENTION_MAX_RECT_SIZE,
  PET_ATTENTION_MAX_TTL_MS,
} from '@wbfm/shared/pet';

export type ApproachAttentionSource = 'task' | 'environment';

export interface ApproachAttentionDisplay {
  displayId: string;
  geometryVersion: number;
  scaleFactor: number;
}

export interface ApproachAttentionOptions {
  now: number;
  display: ApproachAttentionDisplay;
  /** 仅允许既有外部来源；缺省 task。 */
  source?: ApproachAttentionSource;
  /** 单调递增 generation；缺省使用 snapshot.epoch。 */
  generation?: number;
  /** 可选旧会话/旧目标代际校验；不匹配即返回 null。 */
  correlation?: ApproachCorrelation;
}

const ACTIVE_PHASES: ReadonlySet<ApproachStateSnapshot['phase']> = new Set([
  'looking',
  'approaching',
  'arrived',
  'indicating',
]);
const ALLOWED_SOURCES: readonly ApproachAttentionSource[] = ['task', 'environment'];

/** 校验并复制 display 几何摘要；无效返回 null。 */
export function readApproachAttentionDisplay(raw: unknown): ApproachAttentionDisplay | null {
  if (!raw || typeof raw !== 'object') return null;
  const display = raw as Partial<ApproachAttentionDisplay>;
  if (typeof display.displayId !== 'string' || !display.displayId.trim()) return null;
  if (!Number.isInteger(display.geometryVersion) || (display.geometryVersion as number) < 0) return null;
  if (typeof display.scaleFactor !== 'number' || !Number.isFinite(display.scaleFactor) || display.scaleFactor <= 0) {
    return null;
  }
  return {
    displayId: display.displayId,
    geometryVersion: display.geometryVersion as number,
    scaleFactor: display.scaleFactor,
  };
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function correlationMatches(
  snapshot: ApproachStateSnapshot,
  correlation: ApproachCorrelation | undefined,
): boolean {
  if (!correlation) return true;
  if (correlation.sessionId !== undefined && correlation.sessionId !== snapshot.sessionId) return false;
  if (correlation.epoch !== undefined && correlation.epoch !== snapshot.epoch) return false;
  if (correlation.targetId !== undefined && correlation.targetId !== snapshot.target?.targetId) return false;
  if (
    correlation.observationGeneration !== undefined &&
    correlation.observationGeneration !== snapshot.target?.observationGeneration
  ) {
    return false;
  }
  if (correlation.movementId !== undefined && correlation.movementId !== snapshot.movementId) return false;
  if (
    correlation.windowGeneration !== undefined &&
    correlation.windowGeneration !== snapshot.windowGeneration
  ) {
    return false;
  }
  return true;
}

function indicationMatches(
  snapshot: ApproachStateSnapshot,
  target: SpatialTarget,
  display: ApproachAttentionDisplay,
): boolean {
  if (snapshot.phase !== 'indicating') return true;
  const indication = snapshot.indication;
  if (!indication) return false;
  if (indication.targetId !== target.targetId) return false;
  if (indication.observationGeneration !== target.observationGeneration) return false;
  if (indication.sessionId !== snapshot.sessionId || indication.epoch !== snapshot.epoch) return false;
  const anchor = indication.anchor;
  if (
    !anchor ||
    anchor.space !== 'dipGlobal' ||
    anchor.displayId !== display.displayId ||
    anchor.geometryVersion !== display.geometryVersion ||
    anchor.scaleFactor !== display.scaleFactor
  ) {
    return false;
  }
  return Number.isFinite(indication.gaze.targetX) && Number.isFinite(indication.gaze.targetY);
}

function rectMatchesDisplay(
  rect: NonNullable<SpatialTarget['targetRect']>,
  display: ApproachAttentionDisplay,
): boolean {
  if (rect.space !== 'dipGlobal') return false;
  if (rect.displayId !== display.displayId) return false;
  if (rect.geometryVersion !== display.geometryVersion) return false;
  if (rect.scaleFactor !== display.scaleFactor) return false;
  if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return false;
  if (!(rect.width > 0 && rect.height > 0)) return false;
  if (rect.width > PET_ATTENTION_MAX_RECT_SIZE || rect.height > PET_ATTENTION_MAX_RECT_SIZE) return false;
  return Math.abs(rect.x) <= PET_ATTENTION_MAX_ABS_COORD && Math.abs(rect.y) <= PET_ATTENTION_MAX_ABS_COORD;
}

function attentionIdFor(snapshot: ApproachStateSnapshot, targetId: string, generation: number): string {
  const digest = fnv1a32(`${snapshot.sessionId ?? ''}:${snapshot.epoch}:${targetId}:${generation}`);
  return `approach:${digest}:${snapshot.epoch}`;
}

/**
 * 将控制器快照映射为 AttentionTarget：
 * - 仅 looking/approaching/arrived/indicating 且存在有效 dipGlobal targetRect、gaze、会话/代际；
 * - 需与当前 displayId/geometryVersion/scaleFactor 一致且未过期、TTL 不超过外部上限；
 * - 任何不确定情况 fail closed 返回 null，不伪造坐标。
 */
export function adaptApproachSnapshotToAttentionTarget(
  snapshot: ApproachStateSnapshot | null | undefined,
  options: ApproachAttentionOptions,
): AttentionTarget | null {
  if (!snapshot || !options || typeof options !== 'object') return null;
  if (!Number.isFinite(options.now) || options.now < 0) return null;
  if (!ACTIVE_PHASES.has(snapshot.phase)) return null;
  if (!snapshot.sessionId || !Number.isInteger(snapshot.epoch) || snapshot.epoch < 0) return null;
  const display = readApproachAttentionDisplay(options.display);
  if (!display) return null;
  const source = options.source ?? 'task';
  if (!(ALLOWED_SOURCES as readonly string[]).includes(source)) return null;
  if (!correlationMatches(snapshot, options.correlation)) return null;

  const parsed = spatialTargetSchema.safeParse(snapshot.target);
  if (!parsed.success) return null;
  const target = parsed.data;
  if (target.verificationState === 'stale' || target.verificationState === 'unlocated') return null;
  const rect = target.targetRect;
  if (!rect || !rectMatchesDisplay(rect, display)) return null;

  const plan = snapshot.plan;
  if (!plan || !plan.gaze) return null;
  if (!Number.isFinite(plan.gaze.targetX) || !Number.isFinite(plan.gaze.targetY)) return null;
  if (
    (snapshot.phase === 'approaching' || snapshot.phase === 'arrived' || snapshot.phase === 'indicating') &&
    (plan.status !== 'reachable' || !plan.anchor)
  ) {
    return null;
  }
  if (!indicationMatches(snapshot, target, display)) return null;

  const observedAt = target.observedAt;
  const expiresAt = Math.min(target.expiresAt, observedAt + PET_ATTENTION_MAX_TTL_MS);
  if (expiresAt <= observedAt || expiresAt <= options.now) return null;

  const generation = options.generation ?? snapshot.epoch;
  if (!Number.isSafeInteger(generation) || generation < 0) return null;

  const candidate: AttentionTarget = {
    attentionId: attentionIdFor(snapshot, target.targetId, generation),
    generation,
    observedAt,
    expiresAt,
    kind: 'screen-rect',
    source,
    rect: {
      space: 'dipGlobal',
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      displayId: rect.displayId,
      scaleFactor: rect.scaleFactor,
      geometryVersion: rect.geometryVersion,
      observedAt: rect.observedAt,
    },
  };
  const validated = attentionTargetSchema.safeParse(candidate);
  return validated.success ? validated.data : null;
}
