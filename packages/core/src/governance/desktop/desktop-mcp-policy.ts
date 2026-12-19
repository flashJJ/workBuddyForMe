import type { AgentPermissionMode, AgentPolicy, ActionRisk } from '@wbfm/shared/schemas';
import { AGENT_PERMISSION_MODES } from '@wbfm/shared/schemas';
import { matchesToolRule } from '../policy';
import {
  evaluateDesktopPathPolicy,
  extractPathStrings,
  type DesktopPathPolicyOptions,
} from './desktop-path-policy';
import type { DesktopPolicyEval } from './desktop-policy-types';

/**
 * v7.10 Task 1：Windows-MCP 等外部 MCP 桌面工具的参数级显式映射（纯函数）。
 * - FileSystem/App 为复合工具：mode 必须精确命中已登记值（大小写/别名/缺失/未知一律 deny）；
 * - Click/Type/Shortcut 等默认 ask；PowerShell/Registry/Process 默认 deny；
 * - 只有只读观察/FileSystem 读模式进入低风险批量授权白名单；
 * - 非只读动作即使 full_access 仍保持 ask/deny（不自动批准路径写/命令/删除）。
 */

export interface McpActionSpec {
  readonly risk: ActionRisk;
  readonly decision: 'allow' | 'ask' | 'deny';
  readonly minPaths: number;
  readonly pathKeys: readonly string[];
  readonly batchGrantable: boolean;
}
export type WindowsMcpFileSystemMode =
  | 'read' | 'list' | 'search' | 'info' | 'write' | 'copy' | 'move' | 'delete';
export type WindowsMcpAppMode = 'launch' | 'launch_executable' | 'resize' | 'switch';

const FS_SINGLE_PATH_KEYS = ['path', 'filePath', 'file_path'] as const;
const FS_LIST_PATH_KEYS = ['path', 'dir', 'directory', 'filePath', 'file_path', 'paths'] as const;
const FS_COPY_PATH_KEYS = [
  'path', 'paths', 'source', 'sourcePath', 'src', 'from',
  'destination', 'destinationPath', 'dest', 'dst', 'to',
] as const;
const APP_EXEC_PATH_KEYS = ['path', 'filePath', 'file_path', 'executable'] as const;

function spec(
  risk: ActionRisk,
  decision: 'allow' | 'ask' | 'deny',
  minPaths = 0,
  pathKeys: readonly string[] = [],
  batchGrantable = false,
): McpActionSpec {
  return Object.freeze({ risk, decision, minPaths, pathKeys, batchGrantable });
}

export const WINDOWS_MCP_FILESYSTEM_MODE_NAMES = [
  'read', 'list', 'search', 'info', 'write', 'copy', 'move', 'delete',
] as const;
export const WINDOWS_MCP_FILESYSTEM_MODES: Readonly<
  Record<WindowsMcpFileSystemMode, McpActionSpec>
> = Object.freeze({
  read: spec('low', 'allow', 1, FS_SINGLE_PATH_KEYS, true),
  list: spec('low', 'allow', 1, FS_LIST_PATH_KEYS, true),
  search: spec('low', 'allow', 1, FS_SINGLE_PATH_KEYS, true),
  info: spec('low', 'allow', 1, FS_SINGLE_PATH_KEYS, true),
  write: spec('high', 'ask', 1, FS_SINGLE_PATH_KEYS),
  copy: spec('high', 'ask', 2, FS_COPY_PATH_KEYS),
  move: spec('high', 'ask', 2, FS_COPY_PATH_KEYS),
  delete: spec('critical', 'ask', 1, FS_SINGLE_PATH_KEYS),
});

export const WINDOWS_MCP_APP_MODE_NAMES = [
  'switch', 'launch', 'resize', 'launch_executable',
] as const;
export const WINDOWS_MCP_APP_MODES: Readonly<Record<WindowsMcpAppMode, McpActionSpec>> =
  Object.freeze({
    switch: spec('medium', 'ask'),
    launch: spec('high', 'ask'),
    resize: spec('medium', 'ask'),
    launch_executable: spec('critical', 'ask', 0, APP_EXEC_PATH_KEYS),
  });

export const WINDOWS_MCP_READ_TOOL_NAMES = [
  'Snapshot', 'Screenshot', 'DisplayInventory', 'State', 'Wait',
] as const;
export const WINDOWS_MCP_ASK_TOOL_NAMES = [
  'Click', 'Type', 'Shortcut', 'Move', 'Scroll', 'Clipboard', 'MultiSelect', 'MultiEdit',
] as const;
export const WINDOWS_MCP_DENY_TOOL_NAMES = ['PowerShell', 'Registry', 'Process'] as const;

export const WINDOWS_MCP_TOOL_POLICIES: Readonly<Record<string, McpActionSpec>> = Object.freeze({
  ...Object.fromEntries(WINDOWS_MCP_READ_TOOL_NAMES.map((name) => [name, spec('low', 'allow', 0, [], true)])),
  ...Object.fromEntries(WINDOWS_MCP_ASK_TOOL_NAMES.map((name) => [name, spec('high', 'ask')])),
  ...Object.fromEntries(WINDOWS_MCP_DENY_TOOL_NAMES.map((name) => [name, spec('critical', 'deny')])),
});

export interface WindowsMcpPolicyInput {
  toolName: string;
  args: Record<string, unknown>;
  policy: AgentPolicy;
  workspacePath?: string | null;
  permissionMode: AgentPermissionMode;
  platform?: NodeJS.Platform;
}

function denyEval(
  risk: ActionRisk,
  reasonCode: string,
  layer: DesktopPolicyEval['layer'],
  actionId: string,
  mode: string,
  matchedRule?: string,
): DesktopPolicyEval {
  return {
    decision: 'deny', risk, reasonCode, layer, actionId, mode,
    ...(matchedRule ? { matchedRule } : {}),
    requiresExecutionChain: true, skipsHitl: false,
  };
}

function resolveCompoundSpec(
  toolName: 'FileSystem' | 'App',
  rawMode: unknown,
):
  | { ok: true; mode: string; spec: McpActionSpec }
  | { ok: false; eval: DesktopPolicyEval } {
  const table = toolName === 'FileSystem' ? WINDOWS_MCP_FILESYSTEM_MODES : WINDOWS_MCP_APP_MODES;
  if (rawMode === undefined) {
    return {
      ok: false,
      eval: denyEval('critical', 'MODE_REQUIRED', 'mode', `${toolName}:`, ''),
    };
  }
  if (typeof rawMode !== 'string' || rawMode.length === 0 || !Object.hasOwn(table, rawMode)) {
    const raw = typeof rawMode === 'string' ? rawMode : '';
    return {
      ok: false,
      eval: denyEval('critical', 'MODE_UNKNOWN', 'mode', `${toolName}:${raw}`, raw),
    };
  }
  const entry = (table as Record<string, McpActionSpec | undefined>)[rawMode];
  if (entry === undefined) {
    return {
      ok: false,
      eval: denyEval('critical', 'MODE_UNKNOWN', 'mode', `${toolName}:${rawMode}`, rawMode),
    };
  }
  return { ok: true, mode: rawMode, spec: entry };
}

export function evaluateWindowsMcpAction(input: WindowsMcpPolicyInput): DesktopPolicyEval {
  const { toolName, args, policy } = input;
  let actionId = toolName;
  let mode = 'default';
  let actionSpec: McpActionSpec;

  if (toolName === 'FileSystem' || toolName === 'App') {
    const resolved = resolveCompoundSpec(toolName, args.mode);
    if (!resolved.ok) return resolved.eval;
    actionSpec = resolved.spec;
    mode = resolved.mode;
    actionId = `${toolName}:${resolved.mode}`;
  } else {
    const directSpec = Object.hasOwn(WINDOWS_MCP_TOOL_POLICIES, toolName)
      ? WINDOWS_MCP_TOOL_POLICIES[toolName]
      : undefined;
    if (directSpec === undefined) {
      return denyEval('critical', 'UNKNOWN_TOOL', 'default', toolName, 'default');
    }
    actionSpec = directSpec;
  }

  if (!(AGENT_PERMISSION_MODES as readonly string[]).includes(input.permissionMode)) {
    return denyEval(actionSpec.risk, 'MODE_UNKNOWN', 'mode', actionId, mode);
  }
  const deniedRule = policy.tools.deny.find(
    (rule) => matchesToolRule(rule, toolName) || matchesToolRule(rule, actionId),
  );
  if (deniedRule) {
    return denyEval(actionSpec.risk, 'POLICY_DENY', 'policy', actionId, mode, `tool:${deniedRule}`);
  }

  const readLike = actionSpec.decision === 'allow' && actionSpec.risk === 'low';
  const requiresExecutionChain = !readLike;
  if (input.permissionMode === 'plan_only' && !readLike) {
    return denyEval(actionSpec.risk, 'MODE_DENY', 'mode', actionId, mode);
  }

  let paths: string[] | undefined;
  if (actionSpec.pathKeys.length > 0) {
    const extraction = extractPathStrings(args, actionSpec.pathKeys);
    if (!extraction.ok) {
      return denyEval(
        actionSpec.risk, extraction.failure.reasonCode, 'path', actionId, mode,
        extraction.failure.matchedRule,
      );
    }
    if (extraction.rawPaths.length < actionSpec.minPaths) {
      return denyEval(actionSpec.risk, 'PATH_REQUIRED', 'path', actionId, mode);
    }
    if (extraction.rawPaths.length > 0) {
      const pathOptions: DesktopPathPolicyOptions = {
        policy,
        workspacePath: input.workspacePath,
        platform: input.platform,
        requirePaths: actionSpec.minPaths > 0,
      };
      const pathResult = evaluateDesktopPathPolicy(extraction.rawPaths, pathOptions);
      if (!pathResult.ok) {
        return denyEval(
          actionSpec.risk, pathResult.failure.reasonCode, 'path', actionId, mode,
          pathResult.failure.matchedRule,
        );
      }
      paths = pathResult.paths;
    }
  }

  if (actionSpec.decision === 'allow') {
    return {
      decision: 'allow', risk: actionSpec.risk, reasonCode: 'MCP_ACTION_ALLOW', layer: 'risk',
      actionId, mode, ...(paths ? { paths } : {}), requiresExecutionChain, skipsHitl: false,
    };
  }
  if (actionSpec.decision === 'ask') {
    return {
      decision: 'ask', risk: actionSpec.risk, reasonCode: 'MCP_ACTION_ASK', layer: 'risk',
      actionId, mode, ...(paths ? { paths } : {}), requiresExecutionChain, skipsHitl: false,
    };
  }
  return {
    decision: 'deny', risk: actionSpec.risk, reasonCode: 'MCP_ACTION_DENY', layer: 'risk',
    actionId, mode, ...(paths ? { paths } : {}), requiresExecutionChain, skipsHitl: false,
  };
}
