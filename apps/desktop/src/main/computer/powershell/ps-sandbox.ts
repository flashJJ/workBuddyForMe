import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createSandboxTaskRunner } from '@wbfm/sandbox';
import { getEnvFlag } from '@wbfm/config';
import { createPowerShellRunner, type PowerShellRunner } from '../ps';
import { resolveNodeRuntimePath, resolveServerPath } from '../../config';

/**
 * v5.2 M4：桌面控制 PowerShell 走沙箱。
 * 脚本只做 UIA/user32 查询与窗口操作，不需要出网；工作目录固定在已授权的宿主临时目录。
 */
interface SandboxPowerShellOptions {
  isPackaged: boolean;
  timeoutMs?: number;
}

/** 定位宿主脚本：显式环境变量 → 打包 resources → 开发态仓库路径 */
export function resolveSandboxHostPath(isPackaged: boolean): string | null {
  const candidates: string[] = [];
  const hostFromEnv = getEnvFlag('sandboxHost');
  if (hostFromEnv) candidates.push(hostFromEnv);
  if (existsSync(join(process.resourcesPath ?? '', 'sandbox', 'host.mjs'))) {
    candidates.push(join(process.resourcesPath, 'sandbox', 'host.mjs'));
  }
  if (!isPackaged) {
    candidates.push(
      resolve(process.cwd(), 'packages', 'sandbox', 'src', 'host-entry.mjs'),
      resolve(process.cwd(), '..', '..', 'packages', 'sandbox', 'src', 'host-entry.mjs'),
    );
  }
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

export function createSandboxPowerShellRunner(
  options: SandboxPowerShellOptions,
): PowerShellRunner | null {
  const hostPath = resolveSandboxHostPath(options.isPackaged);
  if (!hostPath) return null;
  const hostCwd = join(tmpdir(), 'wbfm-sandbox-host');
  const nodePath = resolveNodeRuntimePath(resolveServerPath()) ?? process.execPath;
  const sandbox = createSandboxTaskRunner({
    hostPath,
    nodePath,
    hostCwd,
    authorizedRoots: () => [hostCwd],
    network: false,
  });
  return createPowerShellRunner({
    sandbox,
    sandboxCwd: hostCwd,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}
