import { z } from 'zod';
import {
  SELF_DATE_KINDS,
  SELF_DESIRE_KINDS,
  SELF_DESIRE_STATUSES,
  SELF_MEMORY_KINDS,
  SELF_MEMORY_STATUSES,
  SELF_STRATEGY_STATUSES,
} from '@wbfm/shared/types';

/**
 * v5.8 `/api/self` 入参约束。
 * `selfKey` 全部可选：缺省由服务端取当前形象（settings.avatarModelId）。
 */

const selfKey = z.string().trim().min(1).max(160).optional();

export const selfProfilePatchSchema = z.object({
  selfKey,
  displayName: z.string().trim().min(1).max(30).optional(),
  selfReference: z.string().trim().max(20).nullable().optional(),
  origin: z.string().trim().max(300).nullable().optional(),
  traits: z.array(z.string()).max(8).optional(),
  likes: z.array(z.string()).max(8).optional(),
  dislikes: z.array(z.string()).max(8).optional(),
  boundaries: z.array(z.string()).max(8).optional(),
  /** 暂停/恢复：只允许 active ↔ paused，归档走重置 */
  status: z.enum(['active', 'paused']).optional(),
});

export const selfResetSchema = z.object({
  selfKey,
  confirm: z.literal(true),
});

export const selfIdParamSchema = z.object({ id: z.string().trim().min(1) });

export const selfMemoryQuerySchema = z.object({
  selfKey,
  status: z.enum(SELF_MEMORY_STATUSES).optional(),
  kind: z.enum(SELF_MEMORY_KINDS).optional(),
  search: z.string().trim().max(80).optional(),
  sort: z.enum(['recent', 'importance']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const selfMemoryActionSchema = z.object({
  selfKey,
  action: z.enum(['confirm', 'archive', 'promote']),
});

export const selfDesireQuerySchema = z.object({
  selfKey,
  status: z.enum(SELF_DESIRE_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const selfDesireCreateSchema = z.object({
  selfKey,
  kind: z.enum(SELF_DESIRE_KINDS),
  content: z.string().trim().min(1).max(60),
  intensity: z.number().min(0).max(1).optional(),
});

export const selfDesirePatchSchema = z.object({
  selfKey,
  status: z.enum(['open', 'pursuing', 'satisfied', 'dropped']),
  intensity: z.number().min(0).max(1).optional(),
});

export const selfReflectSchema = z.object({
  selfKey,
  force: z.boolean().optional(),
});

export const selfLimitQuerySchema = z.object({
  selfKey,
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const selfStrategyQuerySchema = z.object({
  selfKey,
  status: z.enum(SELF_STRATEGY_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const selfStrategyPatchSchema = z
  .object({
    selfKey,
    status: z.enum(['active', 'retired']).optional(),
    statement: z.string().trim().min(1).max(60).optional(),
    locked: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.status !== undefined || value.statement !== undefined || value.locked !== undefined,
    { message: '至少提供 status、statement 或 locked 之一' },
  );

export const selfExportQuerySchema = z.object({
  selfKey,
  format: z.enum(['json', 'md']).optional(),
});

/** v5.10 纪念日：月日合法性由 core 统一校验（含 2 月 29 / 大小月） */
export const selfDateQuerySchema = z.object({ selfKey });

export const selfDateCreateSchema = z.object({
  selfKey,
  kind: z.enum(SELF_DATE_KINDS).optional(),
  title: z.string().trim().min(1).max(40),
  month: z.coerce.number().int().min(1).max(12),
  day: z.coerce.number().int().min(1).max(31),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
  leadDays: z.number().int().min(0).max(7).optional(),
  enabled: z.boolean().optional(),
});

export const selfDatePatchSchema = z
  .object({
    selfKey,
    kind: z.enum(SELF_DATE_KINDS).optional(),
    title: z.string().trim().min(1).max(40).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
    day: z.coerce.number().int().min(1).max(31).optional(),
    year: z.number().int().min(1900).max(2100).nullable().optional(),
    leadDays: z.number().int().min(0).max(7).optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.kind !== undefined ||
      value.title !== undefined ||
      value.month !== undefined ||
      value.day !== undefined ||
      value.year !== undefined ||
      value.leadDays !== undefined ||
      value.enabled !== undefined,
    { message: '至少提供一个要修改的字段' },
  );

export const selfTimelineQuerySchema = z.object({
  selfKey,
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
