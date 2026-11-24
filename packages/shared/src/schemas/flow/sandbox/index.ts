import { z } from 'zod';
import {
  SANDBOX_DEFAULTS,
  SANDBOX_EFFECTIVE_MODES,
  SANDBOX_MODES,
} from '../../../constants/tools';

/**
 * v5.2 工具宿主沙箱契约：
 * - 用户策略（sandbox / app_layer / off）与设置；
 * - 实际运行模式（AppContainer / Low IL / 应用层）；
 * - 宿主健康状态。
 */

export const sandboxModeSchema = z.enum(SANDBOX_MODES);
export type SandboxMode = z.infer<typeof sandboxModeSchema>;

export const sandboxEffectiveModeSchema = z.enum(SANDBOX_EFFECTIVE_MODES);
export type SandboxEffectiveMode = z.infer<typeof sandboxEffectiveModeSchema>;

export const sandboxSettingsSchema = z.object({
  mode: sandboxModeSchema,
  network: z.boolean(),
  hostIdleMs: z.number().int().min(60_000).max(3_600_000),
});
export type SandboxSettings = z.infer<typeof sandboxSettingsSchema>;

export const sandboxSettingsDefaults = SANDBOX_DEFAULTS;

export const sandboxStatusSchema = z.object({
  state: z.enum(['stopped', 'starting', 'running', 'unavailable']),
  mode: sandboxEffectiveModeSchema,
  degraded: z.boolean(),
  degradedReason: z.string().nullable(),
  hostId: z.string().nullable(),
  pid: z.number().int().nullable(),
  lastTaskAt: z.string().nullable(),
  lastError: z.string().nullable(),
  restarts: z.number().int().nonnegative(),
});
export type SandboxStatus = z.infer<typeof sandboxStatusSchema>;

export const sandboxTaskKindSchema = z.enum(['cli', 'powershell']);
export type SandboxTaskKind = z.infer<typeof sandboxTaskKindSchema>;
