/**
 * v6.0 M5：每日剧场调度契约（从 generated.ts 拆出，守行数门禁）。
 */

import { z } from 'zod';
import type { PetScriptGenerationView } from './generated';

/** v6.0 M5：每日自动生成默认开启、20:00 后进入当日窗口；v7.13 每日场次 8×（2 → 16，上限 24 → 192） */
export const PET_SCRIPT_SCHEDULE_LIMITS = {
  defaultPerDay: 16,
  minPerDay: 0,
  maxPerDay: 192,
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

/** v6.1 T5.0c：手动生成（今晚有戏）的阻塞原因 */
export type PetScriptManualBlock = 'model' | 'daily-cap';

/** v6.1 T5.0c：自动生成的阻塞原因 */
export type PetScriptAutoBlock =
  | 'disabled'
  | 'daily-cap'
  | 'window'
  | 'quiet-hours'
  | 'interval';

/** v6.1 T5.0c：设置页「引擎状态」真实快照 */
export interface PetScriptEngineStatus {
  /** 对话模型是否可用（未配置时手动生成会回落本地剧本） */
  modelReady: boolean;
  modelId: string | null;
  /** 手动生成当前能否成功调用模型 */
  canGenerate: boolean;
  manualBlocked: PetScriptManualBlock | null;
  /** 自动生成当前阻塞原因；null = 现在就会触发 */
  autoBlocked: PetScriptAutoBlock | null;
  /** 下次自动生成时间（毫秒）；null = 未排期 */
  nextRunAt: number | null;
  callsRemaining: number;
  tokensRemaining: number;
}

export interface PetScriptStatusView extends PetScriptGenerationView {
  schedule: PetScriptScheduleSummary;
  /** v6.1 T5.0c：逐状态引擎快照（旧客户端可忽略） */
  engine?: PetScriptEngineStatus;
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
