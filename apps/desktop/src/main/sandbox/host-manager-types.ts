import type { SandboxEffectiveMode, SandboxStatus, SandboxTaskKind } from '@wbfm/shared/schemas';

/** v5.2 工具宿主管理器的公开契约（拆出以控文件行数） */

export interface SandboxTaskInput {
  kind: SandboxTaskKind;
  command: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  requestPermission?: (request: unknown) => Promise<boolean>;
}

export interface SandboxTaskResult {
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  mode: SandboxEffectiveMode;
}

export interface SandboxHostManagerOptions {
  hostPath: string;
  nodePath?: string;
  idleMs?: number;
  taskTimeoutMs?: number;
  restartLimit?: number;
  restartWindowMs?: number;
}

export interface SandboxHostManager {
  ensureStarted(): Promise<SandboxStatus>;
  runTask(input: SandboxTaskInput): Promise<SandboxTaskResult>;
  cancel(taskId: string): void;
  status(): SandboxStatus;
  shutdown(reason?: 'idle' | 'quit' | 'reset'): Promise<void>;
}
