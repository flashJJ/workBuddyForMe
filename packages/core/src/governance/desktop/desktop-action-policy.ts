import {
  AGENT_PERMISSION_MODES,
  DEFAULT_AGENT_POLICY,
  DESKTOP_ACTION_META,
  TRUSTED_ARG_FIELDS,
  canonicalJson,
  findTrustedFieldPath,
  isPlainObject,
  validateJsonTree,
  type ActionPolicyDecision,
  type ActionRisk,
  type AgentPermissionMode,
  type AgentPolicy,
  type DesktopActionToolName,
} from '@wbfm/shared/schemas';
import { matchesToolRule } from '../policy';
import { evaluateWindowsMcpAction } from './desktop-mcp-policy';
import { evaluateBrowserOriginPolicy } from './desktop-origin-policy';
import {
  buildActionPolicyDecision,
  safePolicyFingerprint,
  sha256Hex,
  type DesktopTargetSummary,
} from './desktop-policy-binding';
import type { DesktopPolicyEval } from './desktop-policy-types';

/**
 * v7.10 Task 1：桌面动作参数策略纯函数（NFR-1，默认拒绝）。
 * 判定顺序：参数/摘要校验 → server 分发 → 工具/动作与 mode 分类 → 策略 deny/Origin/路径 → 模式/风险结论。
 * 注意：full_access 对内置桌面写工具的 allow 仅表示跳过 HITL（skipsHitl=true），
 * requiresExecutionChain 恒为 true——仍必须经 AttemptGrant/RouteTicket/在线 redeem/目标与代际复核。
 */

export interface DesktopActionPolicyInput {
  /** 执行后端：'builtin' | 'windows-mcp' | 'mcp:windows-mcp'；其他未知 server 一律 deny */
  server: string;
  toolName: string;
  permissionMode: AgentPermissionMode;
  /** 已规范化参数（内置工具）或原始 JSON 对象参数（Windows-MCP）；缺省 {} */
  args?: unknown;
  /** 若提供必须等于 sha256(canonicalJson(args))，防止调用方摘要漂移 */
  argsHash?: string;
  /** 目标 Origin（浏览器工具可省略；browser_open 由 args.url 推导） */
  origin?: string | null;
  /** 目标绑定摘要（仅进入 binding，不替代 Task 3 目标复核） */
  target?: DesktopTargetSummary | null;
  policy: AgentPolicy;
  workspacePath?: string | null;
  platform?: NodeJS.Platform;
}

const TRUSTED_FIELD_SET: ReadonlySet<string> = new Set(TRUSTED_ARG_FIELDS);
const BROWSER_TRUSTED_KEYS: readonly string[] = ['runId', 'allowDomains', 'denyDomains'];
const BROWSER_RUN_ID_ONLY: readonly string[] = ['runId'];
const INVALID_ARGS_HASH = sha256Hex('invalid-args');

function isPermissionMode(value: unknown): value is AgentPermissionMode {
  return typeof value === 'string' && (AGENT_PERMISSION_MODES as readonly string[]).includes(value);
}

function forbiddenTrustedFields(toolName: string): ReadonlySet<string> {
  const meta = Object.hasOwn(DESKTOP_ACTION_META, toolName)
    ? DESKTOP_ACTION_META[toolName as DesktopActionToolName]
    : undefined;
  let allowed: readonly string[] = [];
  if (meta !== undefined && toolName.startsWith('browser_')) {
    allowed = toolName === 'browser_open' ? BROWSER_TRUSTED_KEYS : BROWSER_RUN_ID_ONLY;
  }
  return new Set(TRUSTED_ARG_FIELDS.filter((field) => !allowed.includes(field)));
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

function evaluateBuiltin(
  input: DesktopActionPolicyInput,
  args: Record<string, unknown>,
): DesktopPolicyEval {
  const { toolName, policy } = input;
  if (!Object.hasOwn(DESKTOP_ACTION_META, toolName)) {
    return denyEval('critical', 'UNKNOWN_TOOL', 'default', toolName, 'default');
  }
  const meta = DESKTOP_ACTION_META[toolName as DesktopActionToolName];
  const risk = meta.risk;
  const actionId = toolName;
  if (!isPermissionMode(input.permissionMode)) {
    return denyEval(risk, 'MODE_UNKNOWN', 'mode', actionId, 'default');
  }
  const deniedRule = policy.tools.deny.find((rule) => matchesToolRule(rule, toolName));
  if (deniedRule !== undefined) {
    return denyEval(risk, 'POLICY_DENY', 'policy', actionId, 'default', `tool:${deniedRule}`);
  }

  let origin: string | undefined;
  if (toolName.startsWith('browser_')) {
    const originResult = evaluateBrowserOriginPolicy(toolName, args, input.origin, policy);
    if (!originResult.ok) {
      const layer = originResult.reasonCode === 'INVALID_ARGS' ? 'default' : 'origin';
      return denyEval(risk, originResult.reasonCode, layer, actionId, 'default', originResult.matchedRule);
    }
    origin = originResult.origin;
  } else if (typeof input.origin === 'string' && input.origin.trim().length > 0) {
    origin = input.origin.trim();
  }
  const withOrigin = origin !== undefined ? { origin } : {};

  if (meta.access === 'read') {
    return {
      decision: 'allow', risk, reasonCode: 'MODE_ALLOW', layer: 'mode',
      actionId, mode: 'default', ...withOrigin,
      requiresExecutionChain: false, skipsHitl: false,
    };
  }
  if (input.permissionMode === 'plan_only') {
    return {
      ...denyEval(risk, 'MODE_DENY', 'mode', actionId, 'default'),
      ...withOrigin,
    };
  }
  if (input.permissionMode === 'full_access') {
    return {
      decision: 'allow', risk, reasonCode: 'MODE_ALLOW', layer: 'mode',
      actionId, mode: 'default', ...withOrigin,
      requiresExecutionChain: true, skipsHitl: true,
    };
  }
  return {
    decision: 'ask', risk, reasonCode: 'MODE_ASK', layer: 'mode',
    actionId, mode: 'default', ...withOrigin,
    requiresExecutionChain: true, skipsHitl: false,
  };
}

function normalizeTarget(
  target: unknown,
): { ok: true; value: DesktopTargetSummary | null } | { ok: false } {
  if (target === undefined || target === null) return { ok: true, value: null };
  if (!isPlainObject(target)) return { ok: false };
  const targetId = target.targetId;
  const generation = target.generation;
  if (targetId !== undefined && (typeof targetId !== 'string' || targetId.length === 0)) {
    return { ok: false };
  }
  if (
    generation !== undefined &&
    (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0)
  ) {
    return { ok: false };
  }
  return {
    ok: true,
    value: {
      ...(typeof targetId === 'string' ? { targetId } : {}),
      ...(typeof generation === 'number' ? { generation } : {}),
    },
  };
}

export function evaluateDesktopActionPolicy(input: DesktopActionPolicyInput): ActionPolicyDecision {
  const policy = input.policy ?? DEFAULT_AGENT_POLICY;
  const policyFingerprint = safePolicyFingerprint(policy);
  const server = typeof input.server === 'string' ? input.server : '';
  const toolName = typeof input.toolName === 'string' ? input.toolName : '';
  const rawArgs = input.args === undefined ? {} : input.args;
  const targetResult = normalizeTarget(input.target);
  const target = targetResult.ok ? targetResult.value : null;

  const fail = (
    risk: ActionRisk,
    reasonCode: string,
    layer: DesktopPolicyEval['layer'],
    argsHash = INVALID_ARGS_HASH,
  ): ActionPolicyDecision =>
    buildActionPolicyDecision({
      server, toolName, argsHash, target, policyFingerprint,
      evalResult: denyEval(risk, reasonCode, layer, toolName, ''),
    });

  if (!targetResult.ok) return fail('critical', 'INVALID_ARGS', 'default');
  if (input.origin !== undefined && input.origin !== null && typeof input.origin !== 'string') {
    return fail('critical', 'INVALID_ARGS', 'default');
  }
  if (!isPlainObject(rawArgs)) return fail('critical', 'INVALID_ARGS', 'default');
  const treeError = validateJsonTree(rawArgs);
  if (treeError !== null) return fail('critical', 'INVALID_ARGS', 'default');

  let computedHash: string;
  try {
    computedHash = sha256Hex(canonicalJson(rawArgs));
  } catch {
    return fail('critical', 'INVALID_ARGS', 'default');
  }
  if (input.argsHash !== undefined && input.argsHash !== computedHash) {
    return fail('critical', 'ARGS_HASH_MISMATCH', 'default', computedHash);
  }

  if (server === 'builtin') {
    const injected = findTrustedFieldPath(rawArgs, forbiddenTrustedFields(toolName));
    if (injected !== null) {
      return fail('critical', 'TRUSTED_FIELD_INJECTED', 'default', computedHash);
    }
    const evalResult = evaluateBuiltin(input, rawArgs);
    return buildActionPolicyDecision({
      server, toolName, argsHash: computedHash, target, policyFingerprint, evalResult,
    });
  }
  if (server === 'windows-mcp' || server === 'mcp:windows-mcp') {
    const injected = findTrustedFieldPath(rawArgs, TRUSTED_FIELD_SET);
    if (injected !== null) {
      return fail('critical', 'TRUSTED_FIELD_INJECTED', 'default', computedHash);
    }
    const evaluated = evaluateWindowsMcpAction({
      toolName,
      args: rawArgs,
      policy,
      workspacePath: input.workspacePath,
      permissionMode: input.permissionMode,
      platform: input.platform,
    });
    const origin = typeof input.origin === 'string' && input.origin.trim().length > 0
      ? input.origin.trim()
      : undefined;
    const evalResult = origin !== undefined && evaluated.origin === undefined
      ? { ...evaluated, origin }
      : evaluated;
    return buildActionPolicyDecision({
      server, toolName, argsHash: computedHash, target, policyFingerprint, evalResult,
    });
  }
  return fail('critical', 'UNKNOWN_SERVER', 'default', computedHash);
}
