import type { AttentionTarget } from '@wbfm/shared/schemas';
import {
  PET_EXTERNAL_ATTENTION_SOURCES,
  isStaleAttentionTarget,
  petAttentionEnvelopeSchema,
  type PetSpatialContext,
} from '@wbfm/shared/pet';

/** 渲染层外部目标状态：绑定当前 pet 窗口会话，旧代际/错窗口/错几何一律忽略。 */
export interface ExternalAttentionTracker {
  target: AttentionTarget | null;
  seen: Map<string, { generation: number; attentionId: string }>;
}

export function createExternalAttentionTracker(): ExternalAttentionTracker {
  return { target: null, seen: new Map() };
}

/**
 * 应用一条主进程 envelope。
 * - 非法 schema / 窗口代际不符 / 几何代际不符 / 旧代际：返回 false（不改朝向）；
 * - target=null：清除外部目标（无需几何上下文，也能安全兜底）；
 * - 非空目标缺少几何上下文：fail closed，返回 false。
 */
export function applyExternalAttentionEnvelope(
  tracker: ExternalAttentionTracker,
  raw: unknown,
  context: PetSpatialContext | null,
): boolean {
  const parsed = petAttentionEnvelopeSchema.safeParse(raw);
  if (!parsed.success) return false;
  const envelope = parsed.data;
  if (context && context.windowGeneration !== envelope.windowGeneration) return false;
  if (envelope.target === null) {
    tracker.target = null;
    return true;
  }
  if (!context || context.geometryVersion !== envelope.geometryVersion) return false;
  if (!(PET_EXTERNAL_ATTENTION_SOURCES as readonly string[]).includes(envelope.target.source)) return false;
  if (envelope.target.expiresAt === null) return false;
  const seen = tracker.seen.get(envelope.target.source);
  if (isStaleAttentionTarget(seen, envelope.target)) return false;
  tracker.seen.set(envelope.target.source, {
    generation: envelope.target.generation,
    attentionId: envelope.target.attentionId,
  });
  tracker.target = envelope.target;
  return true;
}
