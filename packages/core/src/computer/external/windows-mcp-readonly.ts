import { evaluateObservationRequest } from '@wbfm/shared/schemas';
import {
  externalAudit, unavailableResult,
  type ExternalMcpChannel, type ExternalObservationOptions,
  type ExternalObservationResult,
} from './types';
import {
  parseWindowsMcpSnapshot, windowsMcpElementsToCandidates, WINDOWS_MCP_PROVIDER,
  type WindowsMcpSnapshotElement,
} from './windows-mcp-snapshot';

/**
 * v7.9 Task 3：Windows-MCP 只读观察适配器（默认 disabled、固定版本/遥测关闭/Python 预检）。
 * 只允许 DisplayInventory/Snapshot/Screenshot 白名单；额外工具或未知状态一律 fail-closed；
 * 不注册到默认 MCP 目录、不影响内置 WindowUiaObservationProvider。
 */
export const WINDOWS_MCP_READONLY_PACKAGE_VERSION = '0.8.5';
export const WINDOWS_MCP_READONLY_ALLOWED_TOOLS = ['DisplayInventory', 'Snapshot', 'Screenshot'] as const;

export interface WindowsMcpReadonlyConfig {
  enabled?: boolean;
  pythonPath?: string;
  pythonVersion?: string;
  packageVersion?: string;
  telemetryDisabled?: boolean;
  allowlist?: readonly string[];
  timeoutMs?: number;
}

export interface NormalizedWindowsMcpReadonlyConfig {
  pythonPath: string;
  pythonVersion: string;
  packageVersion: string;
  allowlist: string[];
  timeoutMs: number;
}

export type WindowsMcpReadonlyConfigCheck =
  | { ok: true; config: NormalizedWindowsMcpReadonlyConfig }
  | { ok: false; reason: 'disabled' | 'version-unpinned' | 'python-too-old' | 'telemetry-not-disabled' | 'tools-invalid' };

function pythonMajorMinor(version: string): [number, number] | null {
  const match = /^(\d+)\.(\d+)(?:\.\d+)*$/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2])];
}

export function validateWindowsMcpReadonlyConfig(config: unknown): WindowsMcpReadonlyConfigCheck {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { ok: false, reason: 'disabled' };
  const raw = config as WindowsMcpReadonlyConfig;
  if (raw.enabled !== true) return { ok: false, reason: 'disabled' };
  if (raw.packageVersion !== WINDOWS_MCP_READONLY_PACKAGE_VERSION) return { ok: false, reason: 'version-unpinned' };
  if (raw.telemetryDisabled !== true) return { ok: false, reason: 'telemetry-not-disabled' };
  if (typeof raw.pythonPath !== 'string' || !raw.pythonPath.trim()) return { ok: false, reason: 'python-too-old' };
  const version = typeof raw.pythonVersion === 'string' ? pythonMajorMinor(raw.pythonVersion) : null;
  if (!version || version[0] < 3 || (version[0] === 3 && version[1] < 13)) {
    return { ok: false, reason: 'python-too-old' };
  }
  const allowlist = Array.isArray(raw.allowlist) ? raw.allowlist.filter((item): item is string => typeof item === 'string') : [];
  if (allowlist.length === 0 || allowlist.length !== raw.allowlist?.length ||
      allowlist.some((name) => !(WINDOWS_MCP_READONLY_ALLOWED_TOOLS as readonly string[]).includes(name)) ||
      new Set(allowlist).size !== allowlist.length) {
    return { ok: false, reason: 'tools-invalid' };
  }
  const timeoutMs = Number.isInteger(raw.timeoutMs) && (raw.timeoutMs as number) >= 100 && (raw.timeoutMs as number) <= 60_000
    ? (raw.timeoutMs as number) : 15_000;
  return {
    ok: true,
    config: {
      pythonPath: raw.pythonPath.trim(),
      pythonVersion: raw.pythonVersion!.trim(),
      packageVersion: raw.packageVersion,
      allowlist: [...allowlist],
      timeoutMs,
    },
  };
}

export function buildWindowsMcpReadonlySpawnSpec(config: WindowsMcpReadonlyConfig): {
  command: string;
  args: string[];
  env: Record<string, string>;
} | null {
  const checked = validateWindowsMcpReadonlyConfig(config);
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

export interface WindowsMcpObserveQuery {
  windowTitleContains?: string;
  name?: string;
  controlType?: string;
  maxCandidates?: number;
}

export interface WindowsMcpReadonlyDeps {
  channel: ExternalMcpChannel;
  config: WindowsMcpReadonlyConfig;
  now?: () => number;
}

function normalizeComparable(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export class WindowsMcpReadonlyProvider {
  private readonly channel: ExternalMcpChannel;
  private readonly rawConfig: WindowsMcpReadonlyConfig;
  private readonly now: () => number;
  private disabledReason: 'whitelist-violation' | null = null;
  private toolsChecked = false;
  private allowedTools = new Set<string>();

  constructor(deps: WindowsMcpReadonlyDeps) {
    this.channel = deps.channel;
    this.rawConfig = deps.config;
    this.now = deps.now ?? Date.now;
  }

  private async ensureToolsConfig(allowlist: readonly string[]): Promise<'ok' | 'whitelist-violation' | 'not-installed' | 'channel-unavailable'> {
    if (this.disabledReason) return this.disabledReason;
    if (!this.toolsChecked) {
      try {
        const tools = await this.channel.listTools('windows-mcp');
        const names = Array.isArray(tools) ? tools.map((tool) => tool.name) : [];
        if (names.some((name) => !allowlist.includes(name))) {
          this.disabledReason = 'whitelist-violation';
          return 'whitelist-violation';
        }
        if (names.length === 0) return 'not-installed';
        this.allowedTools = new Set(names);
        this.toolsChecked = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/ENOENT|not found|找不到|spawn/i.test(message)) return 'not-installed';
        return 'channel-unavailable';
      }
    }
    return 'ok';
  }

  async observe(
    query: WindowsMcpObserveQuery,
    options: ExternalObservationOptions = {},
  ): Promise<ExternalObservationResult> {
    const checked = validateWindowsMcpReadonlyConfig(this.rawConfig);
    if (!checked.ok) return unavailableResult(WINDOWS_MCP_PROVIDER, checked.reason === 'disabled' ? 'disabled' : 'disabled', { auditReason: checked.reason });
    if (this.disabledReason) return unavailableResult(WINDOWS_MCP_PROVIDER, this.disabledReason);
    const safeQuery = query && typeof query === 'object' ? query : {};
    for (const key of ['windowTitleContains', 'name', 'controlType'] as const) {
      const value = safeQuery[key];
      if (value !== undefined && (typeof value !== 'string' || !value.trim() || value.length > 200)) {
        return unavailableResult(WINDOWS_MCP_PROVIDER, 'invalid-query');
      }
    }
    const decision = evaluateObservationRequest({
      kind: 'uia_tree',
      mode: options.mode ?? 'user_once',
      ...(options.settings ? { settings: options.settings } : {}),
      ...(options.context ? { context: options.context } : {}),
    });
    if (!decision.allowed) {
      return unavailableResult(WINDOWS_MCP_PROVIDER, 'observation-denied', { auditReason: decision.reason });
    }
    const toolsState = await this.ensureToolsConfig(checked.config.allowlist);
    if (toolsState !== 'ok') return unavailableResult(WINDOWS_MCP_PROVIDER, toolsState);
    if (!this.allowedTools.has('Snapshot')) {
      this.disabledReason = 'whitelist-violation';
      return unavailableResult(WINDOWS_MCP_PROVIDER, 'whitelist-violation');
    }
    let outcome;
    try {
      outcome = await this.channel.callTool(
        'Snapshot',
        { use_vision: false, use_dom: false, use_annotation: false, use_ui_tree: true },
        checked.config.timeoutMs,
        { sideEffecting: false, ...(options.signal ? { signal: options.signal } : {}) },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/ENOENT|not found|spawn/i.test(message)) return unavailableResult(WINDOWS_MCP_PROVIDER, 'not-installed');
      if (/timeout|超时/i.test(message)) return unavailableResult(WINDOWS_MCP_PROVIDER, 'timeout');
      return unavailableResult(WINDOWS_MCP_PROVIDER, 'channel-unavailable');
    }
    if (!outcome || typeof outcome !== 'object' || typeof outcome.output !== 'string') {
      return unavailableResult(WINDOWS_MCP_PROVIDER, 'invalid-response');
    }
    if (!outcome.ok || outcome.isError) {
      if (outcome.status === 'cancelled') return unavailableResult(WINDOWS_MCP_PROVIDER, 'cancelled');
      if (/timeout|超时/i.test(outcome.output)) return unavailableResult(WINDOWS_MCP_PROVIDER, 'timeout');
      return unavailableResult(WINDOWS_MCP_PROVIDER, 'channel-unavailable');
    }
    const parsed = parseWindowsMcpSnapshot(outcome.output);
    if (!parsed) return unavailableResult(WINDOWS_MCP_PROVIDER, 'invalid-response');
    const flat: WindowsMcpSnapshotElement[] = parsed.windows.flatMap((win) => win.elements);
    const titleQuery = safeQuery.windowTitleContains ? normalizeComparable(safeQuery.windowTitleContains) : null;
    const nameQuery = safeQuery.name ? normalizeComparable(safeQuery.name) : null;
    const roleQuery = safeQuery.controlType ? normalizeComparable(safeQuery.controlType) : null;
    const matched = flat.filter((element) => {
      if (titleQuery && !normalizeComparable(element.windowTitle).includes(titleQuery)) return false;
      if (nameQuery && !normalizeComparable(element.name).includes(nameQuery)) return false;
      if (roleQuery && normalizeComparable(element.role) !== roleQuery) return false;
      return true;
    });
    if (matched.length === 0) {
      return {
        provider: WINDOWS_MCP_PROVIDER,
        status: 'unavailable',
        reason: 'empty',
        candidates: [],
        audit: externalAudit(WINDOWS_MCP_PROVIDER, 'empty', 0, { filteredCount: flat.length, truncated: parsed.truncated }),
      };
    }
    const { candidates } = windowsMcpElementsToCandidates(matched, {
      ...(safeQuery.maxCandidates !== undefined ? { maxCandidates: safeQuery.maxCandidates } : {}),
    });
    const audit = externalAudit(WINDOWS_MCP_PROVIDER, 'success', candidates.length, {
      filteredCount: flat.length - matched.length,
      truncated: parsed.truncated,
    });
    if (candidates.length === 1 && !parsed.truncated) {
      return {
        provider: WINDOWS_MCP_PROVIDER,
        status: 'unique',
        candidate: candidates[0]!,
        candidates: [candidates[0]!],
        audit,
      };
    }
    return {
      provider: WINDOWS_MCP_PROVIDER,
      status: 'needs_confirmation',
      reason: parsed.truncated ? 'result-truncated' : 'ambiguous-name',
      candidates,
      audit,
    };
  }

  recentConfigState(): { enabled: boolean; disabledReason: string | null; toolsChecked: boolean } {
    return {
      enabled: validateWindowsMcpReadonlyConfig(this.rawConfig).ok,
      disabledReason: this.disabledReason,
      toolsChecked: this.toolsChecked,
    };
  }

  nowMs(): number {
    return this.now();
  }
}
