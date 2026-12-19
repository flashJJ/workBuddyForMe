import { DESKTOP_READ_TOOL_NAMES } from '@wbfm/shared/schemas';
import {
  WINDOWS_MCP_FILESYSTEM_MODES,
  WINDOWS_MCP_FILESYSTEM_MODE_NAMES,
  WINDOWS_MCP_READ_TOOL_NAMES,
} from './desktop-mcp-policy';

/**
 * v7.10 Task 1：低风险单模式动作白名单与旧 task grant 复用边界（FR-3 / R0-4）。
 * - 仅只读观察与 FileSystem 读模式（read/list/search/info）可进入批量/旧 grant；
 * - 复合工具整包、路径写/删除、App 任何 mode、命令/注册表/进程与 11 个桌面写工具恒不可批量授权；
 * - 白名单 key 带 server 前缀，避免不同 server 的同名工具碰撞。
 */

function serverKey(server: string): 'builtin' | 'windows-mcp' | null {
  if (server === 'builtin') return 'builtin';
  if (server === 'windows-mcp' || server === 'mcp:windows-mcp') return 'windows-mcp';
  return null;
}

export const LOW_RISK_BATCH_GRANTABLE_ACTIONS: readonly string[] = Object.freeze([
  ...DESKTOP_READ_TOOL_NAMES.map((name) => `builtin:${name}`),
  ...WINDOWS_MCP_FILESYSTEM_MODE_NAMES.filter(
    (mode) => WINDOWS_MCP_FILESYSTEM_MODES[mode].batchGrantable,
  ).map((mode) => `windows-mcp:FileSystem:${mode}`),
  ...WINDOWS_MCP_READ_TOOL_NAMES.map((name) => `windows-mcp:${name}`),
]);

const GRANTABLE_SET: ReadonlySet<string> = new Set(LOW_RISK_BATCH_GRANTABLE_ACTIONS);

/** 解析动作的白名单 key；未知 server、缺 mode 的复合工具返回 null。 */
export function resolveBatchGrantKey(
  server: string,
  toolName: string,
  compoundMode?: unknown,
): string | null {
  const kind = serverKey(server);
  if (kind === null || typeof toolName !== 'string' || toolName.length === 0) return null;
  if (kind === 'builtin') return `builtin:${toolName}`;
  if (toolName === 'FileSystem' || toolName === 'App') {
    if (typeof compoundMode !== 'string' || compoundMode.length === 0) return null;
    return `windows-mcp:${toolName}:${compoundMode}`;
  }
  return `windows-mcp:${toolName}`;
}

export function isLowRiskBatchGrantable(
  server: string,
  toolName: string,
  compoundMode?: unknown,
): boolean {
  const key = resolveBatchGrantKey(server, toolName, compoundMode);
  return key !== null && GRANTABLE_SET.has(key);
}

/** 旧 scope→Set<toolName> 授权仅在命中白名单动作时可复用；桌面写工具恒 false。 */
export function canReuseLegacyTaskGrant(
  server: string,
  toolName: string,
  compoundMode?: unknown,
): boolean {
  return isLowRiskBatchGrantable(server, toolName, compoundMode);
}
