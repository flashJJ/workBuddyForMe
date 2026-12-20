import type { AgentPermissionMode, AgentPolicy } from '@wbfm/shared/schemas';
import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';

/**
 * v7.10 Task 6：Windows-MCP 执行后端的固定版本/遥测/依赖预检与白名单配置（默认 disabled）。
 * 不加入默认 MCP 目录、不随安装包下载；只有固定 0.8.5 + Python>=3.13 + 遥测关闭 + 显式白名单才可启用。
 */
export const WINDOWS_MCP_BACKEND_PACKAGE_VERSION = '0.8.5';
export const WINDOWS_MCP_BACKEND_MIN_PYTHON = '3.13';
/**
 * 后端允许暴露的工具集合：读取/合成/文件/应用 + 交互（交互类按策略仍 ask/deny）。
 * 不含 Clipboard/PowerShell/Registry/Process 等敏感或高危工具（即使配置也不接受）。
 */
export const WINDOWS_MCP_BACKEND_KNOWN_TOOLS = [
  'DisplayInventory', 'Snapshot', 'Screenshot', 'State', 'Wait',
  'Click', 'Type', 'Shortcut', 'Move', 'Scroll', 'MultiSelect', 'MultiEdit',
  'FileSystem', 'App',
] as const;

export interface WindowsMcpBackendConfig {
  enabled?: boolean;
  pythonPath?: string;
  pythonVersion?: string;
  packageVersion?: string;
  telemetryDisabled?: boolean;
  /** 必须显式给出；缺省不启用任何工具。 */
  allowlist?: readonly string[];
  permissionMode?: AgentPermissionMode;
  policy?: AgentPolicy;
  workspacePath?: string | null;
  timeoutMs?: number;
  maxCallsPerMinute?: number;
}

export interface NormalizedWindowsMcpBackendConfig {
  pythonPath: string;
  pythonVersion: string;
  packageVersion: string;
  allowlist: string[];
  permissionMode: AgentPermissionMode;
  policy: AgentPolicy;
  workspacePath: string | null;
  timeoutMs: number;
}

export type WindowsMcpBackendGate =
  | { ok: true; config: NormalizedWindowsMcpBackendConfig }
  | {
      ok: false;
      reason:
        | 'disabled' | 'version-unpinned' | 'python-too-old' | 'telemetry-not-disabled'
        | 'tools-invalid' | 'mode-invalid' | 'limit-invalid';
    };

const MODES: readonly string[] = ['plan_only', 'confirm_each', 'full_access'];

function parsePythonVersion(raw: unknown): [number, number] | null {
  if (typeof raw !== 'string') return null;
  const match = /^(\d+)\.(\d+)(?:\.\d+)*$/.exec(raw.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

export function validateWindowsMcpBackendConfig(config: unknown): WindowsMcpBackendGate {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { ok: false, reason: 'disabled' };
  const raw = config as WindowsMcpBackendConfig;
  if (raw.enabled !== true) return { ok: false, reason: 'disabled' };
  if (raw.packageVersion !== WINDOWS_MCP_BACKEND_PACKAGE_VERSION) return { ok: false, reason: 'version-unpinned' };
  if (raw.telemetryDisabled !== true) return { ok: false, reason: 'telemetry-not-disabled' };
  if (typeof raw.pythonPath !== 'string' || !raw.pythonPath.trim()) return { ok: false, reason: 'python-too-old' };
  const py = parsePythonVersion(raw.pythonVersion);
  if (!py || py[0] < 3 || (py[0] === 3 && py[1] < 13)) return { ok: false, reason: 'python-too-old' };
  if (typeof raw.permissionMode !== 'string' || !MODES.includes(raw.permissionMode)) {
    return { ok: false, reason: 'mode-invalid' };
  }
  const allowlist = Array.isArray(raw.allowlist)
    ? raw.allowlist.filter((item): item is string => typeof item === 'string')
    : [];
  if (allowlist.length === 0 || allowlist.length !== raw.allowlist?.length ||
      new Set(allowlist).size !== allowlist.length ||
      allowlist.some((name) => !(WINDOWS_MCP_BACKEND_KNOWN_TOOLS as readonly string[]).includes(name))) {
    return { ok: false, reason: 'tools-invalid' };
  }
  const timeoutMs = raw.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
    return { ok: false, reason: 'limit-invalid' };
  }
  return {
    ok: true,
    config: {
      pythonPath: raw.pythonPath.trim(),
      pythonVersion: raw.pythonVersion!.trim(),
      packageVersion: raw.packageVersion,
      allowlist: [...allowlist],
      permissionMode: raw.permissionMode as AgentPermissionMode,
      policy: raw.policy ?? DEFAULT_AGENT_POLICY,
      workspacePath: typeof raw.workspacePath === 'string' && raw.workspacePath.trim() ? raw.workspacePath : null,
      timeoutMs,
    },
  };
}

export function buildWindowsMcpBackendSpawnSpec(config: WindowsMcpBackendConfig): {
  command: string;
  args: string[];
  env: Record<string, string>;
} | null {
  const checked = validateWindowsMcpBackendConfig(config);
  if (!checked.ok) return null;
  return {
    command: checked.config.pythonPath,
    args: ['-m', 'windows_mcp', 'serve', '--tools', checked.config.allowlist.join(',')],
    env: {
      ANONYMIZED_TELEMETRY: 'false',
      WINDOWS_MCP_WATCHDOG: 'off',
      WINDOWS_MCP_DISABLE_FLASH: '1',
    },
  };
}
