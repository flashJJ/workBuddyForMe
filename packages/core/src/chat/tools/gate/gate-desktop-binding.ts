import type { OperationBinding } from '@wbfm/shared/schemas';
import { computeOperationBinding } from '../../../governance/index';
import type { ServiceDeps } from '../../../services/base/deps';
import type { ActionApproval } from '../../../tools/guard/action-context';
import type { ToolGateParams, ToolGateResult } from '../tool-gate-types';
import { evaluateDesktopGate, type DesktopGateEvaluated } from './desktop-gate';

/** v7.10 Task 2：门控与桌面策略/绑定之间的适配（审批前后共用同一规范化/绑定计算）。 */

export function hasExplicitToolDeny(
  deps: ServiceDeps,
  toolName: string,
  assistantId: string,
): boolean {
  if (!deps.permissions) return false;
  if (deps.permissions.getPermission(toolName, 'all')?.action === 'deny') return true;
  return deps.permissions.getPermission(toolName, `assistant:${assistantId}`)?.action === 'deny';
}

export function desktopGateInput(
  params: ToolGateParams,
  policy: NonNullable<ToolGateParams['policy']>,
  now: number,
  actionGrants: ServiceDeps['taskGrants'] | null,
) {
  return {
    server: params.server ?? params.source,
    toolName: params.toolName,
    callId: params.callId,
    permissionMode: params.mode ?? policy.defaultMode,
    args: params.args ?? {},
    argsSummary: params.argsSummary,
    policy,
    workspacePath: params.workspacePath ?? null,
    ...(params.origin !== undefined ? { origin: params.origin } : {}),
    target: params.target ?? null,
    runId: params.runId ?? params.approvalContext?.runId ?? null,
    taskScope: params.taskScope ?? null,
    ...(params.runGeneration !== undefined ? { runGeneration: params.runGeneration } : {}),
    ...(params.stopEpoch !== undefined ? { stopEpoch: params.stopEpoch } : {}),
    actionGrants,
    now,
  };
}

export function bindingFromDesktop(
  params: ToolGateParams,
  evaluated: DesktopGateEvaluated,
  policyHash: string,
): OperationBinding {
  return computeOperationBinding({
    tool: params.toolName,
    args: evaluated.approval.bindingArgs,
    cwd: params.workspacePath ?? null,
    policyHash,
    actionBinding: evaluated.approval.actionBinding,
  });
}

/** 审批通过后按当前实际 args 重新规范化并计算绑定；任一步失败均视为漂移 */
export function recomputeDesktopBinding(
  params: ToolGateParams,
  policy: NonNullable<ToolGateParams['policy']>,
  policyHash: string,
  now: number,
): { binding: OperationBinding; evaluated: DesktopGateEvaluated } {
  const current = evaluateDesktopGate(desktopGateInput(params, policy, now, null));
  if (!current.applicable || current.denied || !('approval' in current)) {
    throw new Error('审批绑定已变化（当前参数无法通过桌面参数策略）');
  }
  return { binding: bindingFromDesktop(params, current, policyHash), evaluated: current };
}

/** 审批登记与 SSE 事件共用的桌面展示字段（不含绑定哈希/明文参数） */
export function desktopApprovalExtras(evaluated: DesktopGateEvaluated) {
  return {
    actionSummary: evaluated.approval.actionSummary,
    targetSummary: evaluated.approval.targetSummary,
    scopeSummary: evaluated.approval.scopeSummary,
    expiresAt: evaluated.approval.expiresAt,
    ...(evaluated.approval.irreversibleHint
      ? { irreversibleHint: evaluated.approval.irreversibleHint }
      : {}),
  };
}

/** v7.10 Task 4：免 HITL 放行时的服务端审批来源摘要（不含明文参数/ticketId） */
export function desktopAutoApproval(evaluated: DesktopGateEvaluated): ActionApproval {
  if (evaluated.skipHitlByMode) {
    return { kind: 'mode_allow', mode: evaluated.policyDecision.binding.mode };
  }
  if (evaluated.matchingActionGrant) {
    return { kind: 'action_grant', grantId: evaluated.matchingActionGrant.grantId };
  }
  return { kind: 'gate_allow' };
}

/** v7.10 Task 4：门控放行时返回给执行链的桌面动作元数据（ActionRequest/策略结论/绑定/审批/规范化/target 摘要） */
export function desktopGateOutcome(
  params: ToolGateParams,
  evaluated: DesktopGateEvaluated,
  policyHash: string,
  approval: ActionApproval,
): Pick<
  ToolGateResult,
  | 'actionRequest'
  | 'actionPolicyDecision'
  | 'approvalBinding'
  | 'actionApproval'
  | 'actionNormalized'
  | 'actionTargetSummary'
> {
  const binding = bindingFromDesktop(params, evaluated, policyHash);
  return {
    actionRequest: evaluated.actionRequest,
    actionPolicyDecision: evaluated.policyDecision,
    approvalBinding: binding,
    actionApproval: approval,
    ...(evaluated.normalized
      ? {
          actionNormalized: {
            route: evaluated.normalized.route,
            normalized: evaluated.normalized.normalized,
          },
        }
      : {}),
    actionTargetSummary: evaluated.approval.targetSummary,
  };
}

/** 挂起确认附带的服务器生成授权上下文（remember=task 据此创建 ActionBinding grant） */
export function pendingConfirmationMeta(
  params: ToolGateParams,
  evaluated: DesktopGateEvaluated,
) {
  return {
    actionRequest: evaluated.actionRequest,
    ...(params.runGeneration !== undefined ? { runGeneration: params.runGeneration } : {}),
    ...(params.stopEpoch !== undefined ? { stopEpoch: params.stopEpoch } : {}),
  };
}
