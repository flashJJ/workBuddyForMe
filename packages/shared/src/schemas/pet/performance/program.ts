/**
 * v6.3 M3b：她的小节目（编排缓存）。
 *
 * 节目是「可复用的一段 sequence」：只存时间轴条目，不存执行状态；
 * 调用方用 `pet_perform({ programId })` 复用，执行仍走同一条指令通道。
 */
import { z } from 'zod';
import {
  PET_PERFORMANCE_MAX_SEQUENCE_ITEMS,
  PET_PERFORMANCE_MAX_SEQUENCE_MS,
} from './constants';
import { petPublicSequenceStepSchema } from './directives';

export const PET_PROGRAM_NAME_MAX_CHARS = 60;
/** 最多保留的节目数；超出时服务端拒绝新保存，由用户先删旧节目（v7.13：20 → 100） */
export const PET_PERFORMANCE_MAX_PROGRAMS = 100;

const programItemsSchema = z
  .array(petPublicSequenceStepSchema)
  .min(1)
  .max(PET_PERFORMANCE_MAX_SEQUENCE_ITEMS);

export const petPerformanceProgramSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(PET_PROGRAM_NAME_MAX_CHARS),
    items: programItemsSchema,
    totalMs: z
      .number()
      .int()
      .min(0)
      .max(PET_PERFORMANCE_MAX_SEQUENCE_MS)
      .optional(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((program, ctx) => {
    checkAscending(program.items, ctx);
  });
export type PetPerformanceProgram = z.infer<typeof petPerformanceProgramSchema>;

export const petPerformanceProgramInputSchema = z
  .object({
    name: z.string().trim().min(1).max(PET_PROGRAM_NAME_MAX_CHARS),
    items: programItemsSchema,
    totalMs: z
      .number()
      .int()
      .min(0)
      .max(PET_PERFORMANCE_MAX_SEQUENCE_MS)
      .optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    checkAscending(input.items, ctx);
  });
export type PetPerformanceProgramInput = z.infer<typeof petPerformanceProgramInputSchema>;

function checkAscending(
  items: readonly { atMs: number }[],
  ctx: z.RefinementCtx,
): void {
  let previous = -1;
  items.forEach((item, index) => {
    if (item.atMs <= previous) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['items', index, 'atMs'],
        message: 'atMs 需严格递增',
      });
    }
    previous = item.atMs;
  });
}
