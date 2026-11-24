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
  /** v5.2 M5：显式确认降级到 app_layer 后才允许执行 */
  allowDegraded?: boolean;
}

export interface SandboxRunOutcome {
  exitCode: number | null;
  cancelled: boolean;
  timedOut: boolean;
  mode: SandboxEffectiveMode;
  error: string | null;
  /** 策略/沙箱失败码（sandbox_unavailable / sandbox_unconfirmed…） */
  errorCode?: string;
}

export interface SandboxTaskRunner {
  available(): boolean;
  run(request: SandboxRunRequest): Promise<SandboxRunOutcome>;
  shutdown(): Promise<void>;
  /** 健康状态（M5；可选，测试桩可不实现） */
  status?(): SandboxStatus;
}

/** v5.2 M5：宿主审计事件（由管理器回调，web 侧写入审计账本） */
export type SandboxAuditKind =
  | 'sandbox_host_started'
  | 'sandbox_host_stopped'
  | 'sandbox_degraded'
  | 'sandbox_denied'
  | 'sandbox_task_finished';

export interface SandboxAuditEvent {
  kind: SandboxAuditKind;
  detail: Record<string, unknown>;
}

/** 模式策略判定（纯函数，供 core/web 与测试复用） */
export type SandboxPolicyDecision =
  | {
      action: 'allow';
      effective: SandboxEffectiveMode;
      /** 是否属于降级运行（需审计） */
      degraded: boolean;
    }
  | { action: 'deny'; code: 'sandbox_unavailable' | 'sandbox_unconfirmed'; message: string };

export function decideSandboxPolicy(input: {
  requested: SandboxMode;
  effective: SandboxEffectiveMode;
  /** 是否人工态（无人值守一律禁止降级） */
  interactive: boolean;
  /** 本次运行是否显式确认降级 */
  degradedConfirmed: boolean;
}): SandboxPolicyDecision {
  if (input.requested === 'off' || input.requested === 'app_layer') {
    return { action: 'allow', effective: 'app_layer', degraded: false };
  }
  if (input.effective !== 'app_layer') {
    return { action: 'allow', effective: input.effective, degraded: input.effective !== 'appcontainer' };
  }
  if (!input.interactive) {
    return {
      action: 'deny',
      code: 'sandbox_unavailable',
      message: '无人值守禁止降级为应用层约束',
    };
  }
  if (!input.degradedConfirmed) {
    return {
      action: 'deny',
      code: 'sandbox_unconfirmed',
      message: '沙箱不可用，需显式确认后才能降级运行',
    };
  }
  return { action: 'allow', effective: 'app_layer', degraded: true };
}
