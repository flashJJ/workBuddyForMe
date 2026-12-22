/** CLI 子代理选项与进程树清理辅助（批次 18 从 cli-subagent-provider.ts 外提，守 260 行预警） */
import { spawn, type ChildProcess } from 'node:child_process';
import type { SandboxTaskRunner } from '@wbfm/shared/schemas';

export interface CliSubagentProviderOptions {
  id: string;
  label: string;
  command: string;
  args: readonly string[];
  timeoutMs: number;
  maxOutputBytes: number;
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  pathEnv?: string;
  pathExt?: string;
  /** v5.2：有可用宿主时经沙箱执行；缺省沿用直连 spawn */
  sandbox?: SandboxTaskRunner;
  /** v5.2：沙箱执行前的 cwd 边界校验（FileGuard） */
  assertCwdAllowed?: (cwd: string) => void;
}

export function killProcessTree(child: ChildProcess, platform: NodeJS.Platform, exited: boolean): void {
  if (exited || !child.pid) return;
  if (platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => undefined);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* 进程已退出 */
    }
  }
}
