/**
 * 本地管理 API：motion_assets.performance_json 的受控增量。
 * 只允许评审/来源信息；身份、文件指纹、旧策略列和时间戳均不在此契约内。
 */
import { z } from 'zod';
import {
  ACTION_ACCESS,
  ACTION_USAGES,
  LOOP_QUALITIES,
  REVIEW_STATUSES,
  actionAssetLicenseSchema,
  actionAssetRigCompatibilitySchema,
} from './action-assets';

/** 许可只提交变化键；core 会与已有 license 深合并后按完整 shared schema 校验。 */
export const motionLicensePatchSchema = actionAssetLicenseSchema.partial();

/** rig 同样允许只提交一个键；未提交的键保持原值。 */
export const motionRigCompatibilityPatchSchema = actionAssetRigCompatibilitySchema.partial();

export const motionPerformancePatchSchema = z.object({
  usage: z.enum(ACTION_USAGES).optional(),
  distribution: z.enum(['user-import', 'local-trial']).optional(),
  license: motionLicensePatchSchema.optional(),
  rigCompatibility: motionRigCompatibilityPatchSchema.optional(),
  loopQuality: z.enum(LOOP_QUALITIES).optional(),
  access: z.array(z.enum(ACTION_ACCESS)).min(1).max(3).optional(),
  reviewStatus: z.enum(REVIEW_STATUSES)
    .refine((value) => value !== 'approved', '本地评审不能自审通过为 approved')
    .optional(),
  sourceUrl: z.string().trim().url().max(1000)
    .refine((value) => {
      try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, '来源 URL 仅允许 http/https').optional(),
  author: z.string().trim().min(1).max(160).optional(),
  durationMs: z.number().int().min(0).max(30_000).refine(Number.isSafeInteger).optional(),
}).strict();

export const motionReviewUpdateSchema = motionPerformancePatchSchema.extend({
  /** 可选乐观锁：传 GET/list 读到的 updatedAt；SQLite UTC 文本也按同一时刻比较。 */
  expectedUpdatedAt: z.string().trim().min(1).max(80).optional(),
}).strict().refine(
  (value) => Object.keys(value).some((key) =>
    key !== 'expectedUpdatedAt' && value[key as keyof typeof value] !== undefined),
  { message: '至少提供一个评审元数据字段' },
);

export type MotionPerformancePatch = z.infer<typeof motionPerformancePatchSchema>;
export type MotionReviewUpdateInput = z.infer<typeof motionReviewUpdateSchema>;
