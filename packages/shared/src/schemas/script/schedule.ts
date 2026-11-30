/**
 * v6.0 M5：每日剧场调度契约（从 generated.ts 拆出，守行数门禁）。
 */

import { z } from 'zod';
import type { PetScriptGenerationView } from './generated';

/** v6.0 M5：每日自动生成默认开启、每天 2 场、20:00 后进入当日窗口 */
export const PET_SCRIPT_SCHEDULE_LIMITS = {
  defaultPerDay: 2,
  minPerDay: 0,
  maxPerDay: 24,
  defaultWindowHour: 20,
  minWindowHour: 0,
  maxWindowHour: 23,
} as const;

/** v6.0 M5：每日自动生成摘要（默认开启） */
export interface PetScriptScheduleSummary {
  enabled: boolean;
  /** 每日计划次数（默认 2，可在设置页配置 0–24） */
  perDay: number;
  /** 今日已自动生成次数 */
  runsToday: number;
  /** 每日生成窗口（0–23 点）；到达后才触发 */
  windowHour: number;
}

export interface PetScriptStatusView extends PetScriptGenerationView {
  schedule: PetScriptScheduleSummary;
}

export type PetScriptTickReason =
  | 'ok'
  | 'disabled'
  | 'quiet-hours'
  | 'not-due'
  | 'daily-cap'
  | 'provider'
  | 'invalid';

/** POST /api/pet/script/tick：客户端心跳触发一次「到期检查」 */
export interface PetScriptTickResult extends PetScriptStatusView {
  triggered: boolean;
  reason: PetScriptTickReason;
  issues: string[];
}

export const petScriptScheduleRequestSchema = z
  .object({
    enabled: z.boolean().optional(),
    perDay: z
      .number()
      .int()
      .min(PET_SCRIPT_SCHEDULE_LIMITS.minPerDay)
      .max(PET_SCRIPT_SCHEDULE_LIMITS.maxPerDay)
      .optional(),
    windowHour: z
      .number()
      .int()
      .min(PET_SCRIPT_SCHEDULE_LIMITS.minWindowHour)
      .max(PET_SCRIPT_SCHEDULE_LIMITS.maxWindowHour)
      .optional(),
  })
  .refine(
    (value) =>
      value.enabled !== undefined || value.perDay !== undefined || value.windowHour !== undefined,
    {
      message: 'enabled、perDay 与 windowHour 至少提供一项',
    },
  );
export type PetScriptScheduleRequest = z.infer<typeof petScriptScheduleRequestSchema>;
