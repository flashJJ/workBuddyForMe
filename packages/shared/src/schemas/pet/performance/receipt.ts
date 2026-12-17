/**
 * v6.3 M0：表演请求与回执。
 *
 * 回执是唯一可信的完成信号：`completed` 必须 ok 且无拒绝原因；
 * `rejected/aborted` 必须 ok=false 且带可读原因（枚举内）。
 */

import { z } from 'zod';
import { MISSING_CAPABILITY_KINDS } from '../capabilities/missing';
import { petPerformanceCommandSchema } from './directives';
import { PET_PERFORMANCE_REJECTIONS, PET_PERFORMANCE_STATUSES } from './constants';

/** 主窗/主进程 → 桌宠渲染层的请求（IPC 边界只认这一份） */
export const petPerformanceRequestSchema = z
  .object({
    requestId: z.string().trim().min(1).max(64),
    /** v7.71：主进程重试时的原始 requestId；仅 IPC 投递使用，回执不回传。 */
    rootRequestId: z.string().trim().min(1).max(64).optional(),
    /** v7.71：可选统一意图/活动关联；不替代 requestId 回执配对。 */
    intentId: z.string().trim().min(1).max(80).optional(),
    activityId: z.string().trim().min(1).max(80).optional(),
    command: petPerformanceCommandSchema,
  })
  .strict();
export type PetPerformanceRequest = z.infer<typeof petPerformanceRequestSchema>;

export const petPerformanceReceiptSchema = z
  .object({
    requestId: z.string().trim().min(1).max(64),
    intentId: z.string().trim().min(1).max(80).optional(),
    activityId: z.string().trim().min(1).max(80).optional(),
    status: z.enum(PET_PERFORMANCE_STATUSES),
    ok: z.boolean(),
    /** epoch 毫秒 */
    startedAt: z.number().int().nonnegative(),
    finishedAt: z.number().int().nonnegative(),
    reason: z.enum(PET_PERFORMANCE_REJECTIONS).optional(),
    detail: z.string().max(200).optional(),
    /** v6.3 M3b：未知能力清单（工具层据此给候选，不把 id 塞进 detail 字符串） */
    missing: z
      .array(
        z
          .object({
            kind: z.enum(MISSING_CAPABILITY_KINDS),
            id: z.string().trim().min(1).max(80),
          })
          .strict(),
      )
      .max(16)
      .optional(),
    /** v6.4 M0：场戏执行时被跳过的 cue/actor（只诊断，不影响 completed） */
    skipped: z
      .object({
        kinds: z.array(z.string().trim().min(1).max(40)).max(16),
        actors: z.array(z.string().trim().min(1).max(80)).max(16),
      })
      .strict()
      .optional(),
    /** v7.71 U2-2：按策略降级的失败子步骤（只诊断，不代表对应动作执行完成） */
    degraded: z
      .array(
        z
          .object({
            index: z.number().int().min(0).max(10_000),
            kind: z.string().trim().min(1).max(40),
            reason: z.enum(PET_PERFORMANCE_REJECTIONS),
          })
          .strict(),
      )
      .max(16)
      .optional(),
  })
  .strict()
  .superRefine((receipt, ctx) => {
    if (receipt.finishedAt < receipt.startedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['finishedAt'],
        message: 'finishedAt 不能早于 startedAt',
      });
    }
    if (receipt.status === 'completed') {
      if (!receipt.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ok'],
          message: 'completed 必须 ok=true',
        });
      }
      if (receipt.reason) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reason'],
          message: 'completed 不应带拒绝原因',
        });
      }
      return;
    }
    if (receipt.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ok'],
        message: '未完成必须 ok=false',
      });
    }
    if (!receipt.reason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: '未完成必须带拒绝原因',
      });
    }
  });
export type PetPerformanceReceipt = z.infer<typeof petPerformanceReceiptSchema>;
