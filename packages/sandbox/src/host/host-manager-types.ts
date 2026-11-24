import type {
  SandboxAuditEvent,
  SandboxEffectiveMode,
  SandboxStatus,
  SandboxTaskKind,
} from '@wbfm/shared/schemas';

/** v5.2 工具宿主管理器的公开契约（拆出以控文件行数） */

export interface SandboxTaskInput {
  kind: SandboxTaskKind;
  command: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
  /** CLI 子进程环境（缺省继承宿主环境） */
  env?: Record<string, string>;
  /** 任务启动后立即写入子进程 stdin 的内容（如 CLI run 帧） */
  stdin?: string;
  /** 取消信号：触发后向宿主发送 cancel 并返回 cancelled 结果 */
  signal?: AbortSignal;
  onStarted?: (taskId: string) => void;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  requestPermission?: (request: unknown) => Promise<boolean>;
}

export interface SandboxTaskResult {
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  mode: SandboxEffectiveMode;
  /** 调用方主动取消 */
  cancelled?: boolean;
}

export interface SandboxHostManagerOptions {
  hostPath: string;
  nodePath?: string;
  idleMs?: number;
  taskTimeoutMs?: number;
  restartLimit?: number;
  restartWindowMs?: number;
  /** 实际模式；缺省按探测结果（appcontainer → low_integrity → app_layer） */
  mode?: SandboxEffectiveMode;
  profileName?: string;
  /** 是否声明 internetClient 能力，默认 true */
  network?: boolean;
  /** 宿主工作目录（需要 AppContainer 修改权限） */
  hostCwd?: string;
  /** FileGuard 授权根（AppContainer 授予修改权限） */
  authorizedRoots?: () => string[];
  /** v5.2 M5：宿主生命周期审计回调 */
  onAudit?: (event: SandboxAuditEvent) => void;
}

export interface SandboxHostManager {
  ensureStarted(): Promise<SandboxStatus>;
  runTask(input: SandboxTaskInput): Promise<SandboxTaskResult>;
  cancel(taskId: string): void;
  status(): SandboxStatus;
  shutdown(reason?: 'idle' | 'quit' | 'reset'): Promise<void>;
}

export function createInitialSandboxStatus(): SandboxStatus {
  return {
    state: 'stopped',
    mode: 'app_layer',
    degraded: false,
    degradedReason: null,
    hostId: null,
    pid: null,
    lastTaskAt: null,
    lastError: null,
    restarts: 0,
  };
}
