import {
  normalizeDesktopAction,
  type ActionPolicyDecision,
  type ActionRequest,
  type ActionRisk,
  type AgentPermissionMode,
  type AgentPolicy,
  type DesktopActionErrorCode,
  type DesktopTrustedContext,
  type NormalizedDesktopAction,
} from '@wbfm/shared/schemas';
import { evaluateDesktopActionPolicy } from '../../../governance/desktop/desktop-action-policy';
import { isDesktopWriteTool } from '../../../governance/policy';
import type {
  ActionGrantRecord,
  TaskGrantRegistry,
} from '../../../services/task/task-grants';
import { redactApprovalSummary } from './approval-redaction';
import {
  buildApprovalMeta,
  deriveTargetId,
  deriveTargetSource,
  validateTargetInput,
  type DesktopApprovalMeta,
  type DesktopGateTarget,
} from './desktop-approval-meta';

export {
  DESKTOP_APPROVAL_TTL_MS,
  IRREVERSIBLE_DESKTOP_HINT,
  type DesktopApprovalMeta,
  type DesktopGateTarget,
} from './desktop-approval-meta';

/**
 * v7.10 Task 2：gateToolPermission 的桌面参数策略接入（纯函数，供门控查询）。
 * - 仅桌面写工具与 Windows-MCP 适用；只读桌面工具不在此改变现有 allow 行为；
 * - 内置写工具在门控点经 normalizeDesktopAction 规范化一次，审批绑定/argsHash/ActionRequest 共用；
 * - 旧 task grant 不被读取；仅 full_access 模式 allow（skipsHitl）或匹配的 ActionBinding grant 可免 HITL，
 *   两者仍返回 requiresExecutionChain=true 的 ActionRequest，最终由 GuardedToolExecutor 强制票据链。
 */

const NORMALIZE_ERROR_CODES: Record<DesktopActionErrorCode, string> = {
  unknown_tool: 'UNKNOWN_TOOL',
  invalid_json: 'INVALID_JSON',
  duplicate_json_key: 'DUPLICATE_JSON_KEY',
  invalid_args: 'INVALID_ARGS',
  trusted_field_injected: 'ARG_TRUSTED_FIELD_INJECTED',
  trusted_context_unconsumed: 'TRUSTED_CONTEXT_UNCONSUMED',
};

export interface DesktopGateInput {
  server: string;
  toolName: string;
  callId: string;
  permissionMode: AgentPermissionMode;
  args: unknown;
  argsSummary: string;
  policy: AgentPolicy;
  workspacePath?: string | null;
  origin?: string;
  target?: DesktopGateTarget | null;
  runId?: string | null;
  taskScope?: string | null;
  runGeneration?: number;
  stopEpoch?: number;
  actionGrants?: Pick<TaskGrantRegistry, 'matchActionGrant'> | null;
  now: number;
}

export interface DesktopGateDenied {
  applicable: true;
  denied: {
    reasonCode: string;
    message: string;
    matchedRule?: string;
    risk?: ActionRisk;
  };
  policyDecision?: ActionPolicyDecision;
  normalized?: NormalizedDesktopAction;
}

export interface DesktopGateEvaluated {
  applicable: true;
  denied?: undefined;
  normalized?: NormalizedDesktopAction;
  policyDecision: ActionPolicyDecision;
  actionRequest: ActionRequest;
  approval: DesktopApprovalMeta;
  skipHitlByMode: boolean;
  matchingActionGrant: ActionGrantRecord | null;
}

export type DesktopGateResult =
  | { applicable: false }
  | DesktopGateDenied
  | DesktopGateEvaluated;

export function isDesktopGateApplicable(server: string, toolName: string): boolean {
  if (server === 'windows-mcp' || server === 'mcp:windows-mcp') return true;
  return server === 'builtin' && isDesktopWriteTool(toolName);
}

function deny(
  reasonCode: string,
  message: string,
  extra: Partial<DesktopGateDenied> = {},
): DesktopGateDenied {
  return {
    applicable: true,
    denied: {
      reasonCode,
      message,
      ...(extra.policyDecision ? { risk: extra.policyDecision.risk } : {}),
      ...(extra.policyDecision?.matchedRule
        ? { matchedRule: extra.policyDecision.matchedRule }
        : {}),
    },
    ...extra,
  };
}

export function evaluateDesktopGate(input: DesktopGateInput): DesktopGateResult {
  if (!isDesktopGateApplicable(input.server, input.toolName)) return { applicable: false };
  const targetValidation = validateTargetInput(input.target);
  if (targetValidation === 'invalid') {
    return deny('INVALID_ARGS', '目标绑定字段非法（需 targetId 与非负安全整数 generation）');
  }

  const isBuiltin = input.server === 'builtin';
  let normalized: NormalizedDesktopAction | undefined;
  let policyArgs: unknown = input.args;
  if (isBuiltin) {
    const runId = input.runId;
    let trustedContext: DesktopTrustedContext | undefined;
    if (input.toolName.startsWith('browser_')) {
      if (typeof runId !== 'string' || runId.length === 0) {
        return deny('INVALID_ARGS', `浏览器工具 ${input.toolName} 缺少受信任的 runId`);
      }
      trustedContext = input.toolName === 'browser_open'
        ? {
            runId,
            policyDomains: {
              allow: [...input.policy.domains.allow],
              deny: [...input.policy.domains.deny],
            },
          }
        : { runId };
    }
    const normalizedResult = normalizeDesktopAction(input.toolName, input.args, trustedContext);
    if (!normalizedResult.ok) {
      return deny(NORMALIZE_ERROR_CODES[normalizedResult.errorCode], normalizedResult.message);
    }
    normalized = normalizedResult;
    policyArgs = normalized.normalized;
  }

  const preparedTarget = targetValidation;
  const argsRecord =
    policyArgs && typeof policyArgs === 'object' && !Array.isArray(policyArgs)
      ? (policyArgs as Record<string, unknown>)
      : {};
  const targetId = preparedTarget?.targetId ?? deriveTargetId(input.toolName, argsRecord, input.origin);
  const targetGeneration = preparedTarget?.generation ?? 0;
  const targetSource = preparedTarget?.source ?? deriveTargetSource(input.toolName, input.server);

  const policyDecision = evaluateDesktopActionPolicy({
    server: input.server,
    toolName: input.toolName,
    permissionMode: input.permissionMode,
    args: policyArgs,
    ...(normalized ? { argsHash: normalized.argsHash } : {}),
    ...(input.origin !== undefined ? { origin: input.origin } : {}),
    target: { targetId, generation: targetGeneration },
    policy: input.policy,
    ...(input.workspacePath !== undefined ? { workspacePath: input.workspacePath } : {}),
  });

  if (policyDecision.decision === 'deny') {
    const reason = policyDecision.matchedRule
      ? `${policyDecision.reasonCode}（${policyDecision.matchedRule}）`
      : policyDecision.reasonCode;
    return deny(policyDecision.reasonCode, reason, {
      policyDecision,
      ...(normalized ? { normalized } : {}),
    });
  }

  const bindingArgs = normalized
    ? (normalized.normalized as Record<string, unknown>)
    : (policyArgs as Record<string, unknown>);
  const origin = policyDecision.binding.origin ?? input.origin;
  const effectiveArgsSummary = redactApprovalSummary(input.argsSummary);
  const runId = input.runId ?? input.taskScope ?? '';
  const approval = buildApprovalMeta({
    decision: policyDecision,
    args: bindingArgs,
    argsSummary: effectiveArgsSummary,
    targetId,
    targetGeneration,
    targetSource,
    now: input.now,
  });
  const actionRequest: ActionRequest = {
    runId,
    ...(input.taskScope ? { taskScope: input.taskScope } : {}),
    callId: input.callId,
    target: {
      targetId,
      generation: targetGeneration,
      source: targetSource,
      ...(origin ? { origin } : {}),
      ...(runId && input.toolName.startsWith('browser_') ? { runId } : {}),
    },
    action: {
      server: input.server,
      toolName: input.toolName,
      actionId: policyDecision.binding.actionId,
      mode: policyDecision.binding.mode,
      risk: policyDecision.risk,
      ...(policyDecision.binding.path !== undefined ? { path: policyDecision.binding.path } : {}),
      ...(policyDecision.binding.paths !== undefined ? { paths: policyDecision.binding.paths } : {}),
      ...(origin !== undefined ? { origin } : {}),
      argsHash: policyDecision.binding.argsHash,
      argsSummary: effectiveArgsSummary,
    },
    requestedAt: new Date(input.now).toISOString(),
    expiresAt: approval.expiresAt,
    policyVersion: policyDecision.policyVersion,
    policyHash: policyDecision.policyHash,
  };
  const matchingActionGrant =
    input.actionGrants && input.taskScope
      ? input.actionGrants.matchActionGrant({
          scope: input.taskScope,
          toolName: input.toolName,
          actionId: policyDecision.binding.actionId,
          mode: policyDecision.binding.mode,
          targetId,
          targetGeneration,
          argsHash: policyDecision.binding.argsHash,
          ...(policyDecision.binding.paths !== undefined ? { paths: policyDecision.binding.paths } : {}),
          ...(origin !== undefined ? { origin } : {}),
          now: input.now,
          ...(input.runGeneration !== undefined ? { runGeneration: input.runGeneration } : {}),
          ...(input.stopEpoch !== undefined ? { stopEpoch: input.stopEpoch } : {}),
        })
      : null;
  return {
    applicable: true,
    ...(normalized ? { normalized } : {}),
    policyDecision,
    actionRequest,
    approval,
    skipHitlByMode: policyDecision.decision === 'allow' && policyDecision.skipsHitl,
    matchingActionGrant,
  };
}
