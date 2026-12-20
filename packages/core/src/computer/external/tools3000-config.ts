import { normalizeExternalPath } from './path-policy';

/**
 * v7.9 Task 3：Tools3000 固定版本/只读白名单/allowedRoots 配置与结果解析（纯函数）。
 * 固定 server 名 tools3000、版本 1.7.8；只允许 search_files/search_content/get_index_status。
 */
export const TOOLS3000_SERVER_NAME = 'tools3000';
export const TOOLS3000_PACKAGE_VERSION = '1.7.8';
export const TOOLS3000_ALLOWED_TOOLS = ['search_files', 'search_content', 'get_index_status'] as const;

export interface Tools3000ReadonlyConfig {
  enabled?: boolean;
  packageVersion?: string;
  serverName?: string;
  commandPath?: string;
  args?: readonly string[];
  configPath?: string;
  allowedRoots?: readonly string[];
  maxResults?: number;
  timeoutMs?: number;
}

export interface NormalizedTools3000Config {
  serverName: string;
  commandPath?: string;
  args: string[];
  configPath?: string;
  allowedRoots: string[];
  maxResults: number;
  timeoutMs: number;
}

export type Tools3000ConfigCheck =
  | { ok: true; config: NormalizedTools3000Config }
  | { ok: false; reason: 'disabled' | 'version-unpinned' | 'server-invalid' | 'roots-invalid' | 'limit-invalid' };

export function validateTools3000Config(config: unknown): Tools3000ConfigCheck {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { ok: false, reason: 'disabled' };
  const raw = config as Tools3000ReadonlyConfig;
  if (raw.enabled !== true) return { ok: false, reason: 'disabled' };
  if (raw.packageVersion !== TOOLS3000_PACKAGE_VERSION) return { ok: false, reason: 'version-unpinned' };
  if (raw.serverName !== TOOLS3000_SERVER_NAME) return { ok: false, reason: 'server-invalid' };
  const roots = Array.isArray(raw.allowedRoots)
    ? raw.allowedRoots.map((root) => typeof root === 'string' ? normalizeExternalPath(root) : null)
    : [];
  if (roots.length === 0 || roots.some((root) => root === null)) return { ok: false, reason: 'roots-invalid' };
  const maxResults = raw.maxResults ?? 20;
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 50) return { ok: false, reason: 'limit-invalid' };
  const timeoutMs = raw.timeoutMs ?? 8000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) return { ok: false, reason: 'limit-invalid' };
  const args = Array.isArray(raw.args) && raw.args.length > 0
    ? raw.args.filter((arg): arg is string => typeof arg === 'string')
    : ['mcp'];
  return {
    ok: true,
    config: {
      serverName: TOOLS3000_SERVER_NAME,
      ...(typeof raw.commandPath === 'string' && raw.commandPath.trim() ? { commandPath: raw.commandPath.trim() } : {}),
      args,
      ...(typeof raw.configPath === 'string' && raw.configPath.trim() ? { configPath: raw.configPath.trim() } : {}),
      allowedRoots: roots as string[],
      maxResults,
      timeoutMs,
    },
  };
}

export function buildTools3000SpawnSpec(config: Tools3000ReadonlyConfig): {
  command: string;
  args: string[];
  env: Record<string, string>;
} | null {
  const checked = validateTools3000Config(config);
  if (!checked.ok || !checked.config.commandPath) return null;
  return {
    command: checked.config.commandPath,
    args: [...checked.config.args],
    env: checked.config.configPath ? { TOOLS3000_CONFIG_PATH: checked.config.configPath } : {},
  };
}

interface RawToolEntry {
  path?: unknown;
  fullPath?: unknown;
  filePath?: unknown;
  file?: unknown;
  name?: unknown;
  fileName?: unknown;
  title?: unknown;
}

function collectEntries(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  for (const key of ['results', 'items', 'files', 'matches', 'entries', 'paths', 'data']) {
    const value = obj[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = collectEntries(value);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

function entryPath(entry: unknown): { path: string | null; label?: string } {
  if (typeof entry === 'string') return { path: entry };
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { path: null };
  const record = entry as RawToolEntry;
  const pathValue = [record.path, record.fullPath, record.filePath, record.file]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const labelValue = [record.name, record.fileName, record.title]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return { path: pathValue ?? null, ...(labelValue ? { label: labelValue } : {}) };
}

export function parseTools3000SearchOutput(
  output: string,
): { entries: Array<{ path: string; label?: string }> } | null {
  if (typeof output !== 'string' || !output.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  const entries: Array<{ path: string; label?: string }> = [];
  for (const item of collectEntries(parsed)) {
    const resolved = entryPath(item);
    if (resolved.path) entries.push({ path: resolved.path, ...(resolved.label ? { label: resolved.label } : {}) });
  }
  return { entries };
}
