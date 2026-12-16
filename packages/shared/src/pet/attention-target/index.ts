/**
 * v7.7 Task 5：主进程 → 桌宠的外部注意力目标只读事件契约。
 * 只做 schema、输入净化与代际判伪，不依赖 Electron / Three。
 */
import { z } from 'zod';
import { attentionTargetSchema, type AttentionTarget } from '../../schemas/media/spatial/attention';

/** 主进程 → 桌宠窗：目标或清除事件（只读推送）。 */
export const PET_ATTENTION_TARGET_CHANNEL = 'pet:attention-target';
/** 桌宠窗 → 主进程：读取当前已绑定目标（仅当前 pet sender）。 */
export const PET_ATTENTION_TARGET_QUERY_CHANNEL = 'pet:get-attention-target';

export const PET_ATTENTION_MAX_TTL_MS = 3_600_000;
export const PET_ATTENTION_MAX_ABS_COORD = 1_000_000;
export const PET_ATTENTION_MAX_RECT_SIZE = 100_000;

/** 外部通道不接受 dev 调试或内部隐私/睡眠常驻源。 */
export const PET_EXTERNAL_ATTENTION_SOURCES = [
  'user',
  'speech',
  'pointer',
  'task',
  'environment',
] as const;

const nonNegativeInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** 绑定的窗口/几何代际 + 目标（null 表示清除外部目标）。 */
export const petAttentionEnvelopeSchema = z.object({
  windowGeneration: nonNegativeInt,
  geometryVersion: nonNegativeInt,
  target: attentionTargetSchema.nullable(),
}).strict();
export type PetAttentionEnvelope = z.infer<typeof petAttentionEnvelopeSchema>;

/**
 * 主进程边界净化：拒绝非外部来源、无 TTL、超大/已过期 TTL、非 dipGlobal 屏幕目标
 * 与超大坐标/矩形。失败返回 null（调用方 fail closed，不改变当前朝向）。
 */
export function sanitizeExternalAttentionTarget(raw: unknown, now = Date.now()): AttentionTarget | null {
  const parsed = attentionTargetSchema.safeParse(raw);
  if (!parsed.success) return null;
  const target = parsed.data;
  if (!(PET_EXTERNAL_ATTENTION_SOURCES as readonly string[]).includes(target.source)) return null;
  if (target.expiresAt === null) return null;
  const ttl = target.expiresAt - target.observedAt;
  if (ttl <= 0 || ttl > PET_ATTENTION_MAX_TTL_MS) return null;
  if (target.expiresAt <= now) return null;
  if (target.kind === 'yaw') return target;
  const rect = target.kind === 'screen-rect' ? target.rect : target.point;
  if (rect.space !== 'dipGlobal') return null;
  if (Math.abs(rect.x) > PET_ATTENTION_MAX_ABS_COORD ||
      Math.abs(rect.y) > PET_ATTENTION_MAX_ABS_COORD) return null;
  if (target.kind === 'screen-rect' &&
      (target.rect.width > PET_ATTENTION_MAX_RECT_SIZE || target.rect.height > PET_ATTENTION_MAX_RECT_SIZE)) {
    return null;
  }
  return target;
}

/** 旧代际/同代际不同 ID 判伪（与 AttentionDirector 的 seen 规则一致）。 */
export function isStaleAttentionTarget(
  seen: { generation: number; attentionId: string } | undefined,
  target: Pick<AttentionTarget, 'generation' | 'attentionId'>,
): boolean {
  if (!seen) return false;
  if (target.generation < seen.generation) return true;
  return target.generation === seen.generation && target.attentionId !== seen.attentionId;
}
