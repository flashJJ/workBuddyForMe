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

/**
 * 宿主任务执行器契约（v5.2 M3）：
 * 由 `@wbfm/sandbox` 实现，core 通过依赖注入使用，避免 core 反向依赖原生包。
 */
export interface SandboxRunRequest {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  /** 启动后写入子进程 stdin 的初始内容（CLI run 帧） */
  stdin?: string;
  timeoutMs: number;
  onStdout(chunk: string): void;
  onStderr(chunk: string): void;
  requestPermission?(request: unknown): Promise<boolean>;
  signal?: AbortSignal;
}

export interface SandboxRunOutcome {
  exitCode: number | null;
  cancelled: boolean;
  timedOut: boolean;
  mode: SandboxEffectiveMode;
  error: string | null;
}

export interface SandboxTaskRunner {
  available(): boolean;
  run(request: SandboxRunRequest): Promise<SandboxRunOutcome>;
  shutdown(): Promise<void>;
}
