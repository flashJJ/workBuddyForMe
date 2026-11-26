import { z } from 'zod';
import {
  MEMORY_KINDS,
  MEMORY_STATUSES,
  MEMORY_VERIFICATION_STATUSES,
  type MemoryKind,
  type MemoryStatus,
  type MemoryVerificationStatus,
} from '../../types/domain';

const kindSchema = z.enum([...MEMORY_KINDS] as [MemoryKind, ...MemoryKind[]]);
const statusSchema = z.enum([...MEMORY_STATUSES] as [MemoryStatus, ...MemoryStatus[]]);
const verificationSchema = z.enum(
  [...MEMORY_VERIFICATION_STATUSES] as [MemoryVerificationStatus, ...MemoryVerificationStatus[]],
);
const contentSchema = z.string().trim().min(1, '记忆内容不能为空').max(500, '记忆内容最长 500 字符');
const importanceSchema = z.number().min(0).max(1).default(0.5);

/** 管理 UI 手工新建记忆 */
export const memoryCreateSchema = z.object({
  kind: kindSchema,
  content: contentSchema,
  importance: importanceSchema,
  /** v5.4：可选稳定主体键（评测/脚本用于识别与清理自己写入的记忆） */
  subjectKey: z.string().trim().min(3).max(80).optional(),
  sourceConversationId: z.string().trim().min(1).nullable().optional(),
});
export type MemoryCreateInput = z.infer<typeof memoryCreateSchema>;

/** 管理 UI 编辑记忆（内容/类别/重要性/归档状态）与 v4.21 治理动作 */
export const memoryUpdateSchema = z
  .object({
    kind: kindSchema.optional(),
    content: contentSchema.optional(),
    importance: importanceSchema.optional(),
    status: statusSchema.optional(),
    /** v4.21：固定/取消固定（硬约束不允许取消） */
    pinned: z.boolean().optional(),
    /** v4.21：升权/降权 0.1（落在 importance，不新增字段） */
    weight: z.enum(['up', 'down']).optional(),
    /** v4.21：把这些记忆合并到当前条目（来源归档） */
    mergeIds: z.array(z.string().trim().min(1)).max(20).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, '至少提供一个更新字段');
export type MemoryUpdateInput = z.infer<typeof memoryUpdateSchema>;

/** 管理页列表查询：类别/状态过滤 + 内容搜索 + 时间线范围（GET query 均为字符串） */
const queryDateSchema = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), '日期格式不正确');
export const memoryListQuerySchema = z.object({
  kind: kindSchema.optional(),
  status: statusSchema.optional(),
  /** v5.4：按验证状态过滤（规则面板） */
  verificationStatus: verificationSchema.optional(),
  search: z.string().trim().min(1).max(100).optional(),
  from: queryDateSchema.optional(),
  to: queryDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(200),
});
export type MemoryListQuery = z.infer<typeof memoryListQuerySchema>;

/** v5.4：规则确认/反驳 */
export const memoryVerifySchema = z.object({
  status: z.enum(['confirmed', 'refuted']),
});
export type MemoryVerifyInput = z.infer<typeof memoryVerifySchema>;

/** v5.5：变更追溯聚合查询（assistantId 由路由读取） */
export const memoryChangesQuerySchema = z.object({
  since: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  source: z.enum(['all', 'memory', 'workspace']).default('all'),
});
export type MemoryChangesQuery = z.infer<typeof memoryChangesQuerySchema>;

/** v5.5：对话级待确认候选查询 */
export const memoryPendingQuerySchema = z.object({
  conversationId: z.string().trim().min(1),
  limit: z.coerce.number().int().min(1).max(5).default(3),
});
export type MemoryPendingQuery = z.infer<typeof memoryPendingQuerySchema>;

/** 清空记忆库请求体（预留分类/状态范围；当前仅支持全量） */
export const memoryClearSchema = z.object({
  status: statusSchema.optional(),
});
export type MemoryClearInput = z.infer<typeof memoryClearSchema>;
