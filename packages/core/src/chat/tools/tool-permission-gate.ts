import { DEFAULT_AGENT_POLICY, type OperationBinding } from '@wbfm/shared/schemas';
import type { ConfirmationSettlement } from '../../services/task/pending-confirmations';
import {
  agentPolicyHash,
  auditCritical,
  computeOperationBinding,
  evaluateAgentPolicy,
  extractDomain,
  extractPathTargets,
  summarizeBinding,
} from '../../governance/index';
import type { OrchestratorEvent } from '../base/types';
import type { ToolGateParams, ToolGateResult } from './tool-gate-types';
import { deniedWithEvent } from './tool-gate-denial';
import { evaluateDesktopGate } from './gate/desktop-gate';
import { redactApprovalSummary } from './gate/approval-redaction';
import {
  bindingFromDesktop,
  desktopApprovalExtras,
  desktopAutoApproval,
  desktopGateInput,
  desktopGateOutcome,
  hasExplicitToolDeny,
} from './gate/gate-desktop-binding';
import {
  buildDecisionSnapshot,
  openApprovalChannel,
  recordApprovalSettlement,
  resolveApprovedExecution,
} from './gate/approval-flow';

export type { ApprovalContext, ToolGateParams, ToolGateResult } from './tool-gate-types';

/**
 * v0.6 M2 权限门控 + v2.13 策略 / 审批绑定 + v7.10 Task 2 桌面参数策略：
 * 策略 deny → 显式授权 deny → 桌面参数策略（规范化/路径/Origin/风险）→ 模式/授权记录（桌面写仅 full_access 或 ActionBinding grant）→ HITL。
 * 关键时序：先调 confirmations.request() 注册挂起项，再 yield
 * tool_confirmation_required 事件（Promise executor 同步注册）。
 */
export async function* gateToolPermission(
  params: ToolGateParams,
): AsyncGenerator<OrchestratorEvent, ToolGateResult> {
  const { deps, tool, toolName, callId, assistantId, permission, taskScope, approvalContext } = params;
  const policy = params.policy ?? deps.agentPolicy?.() ?? DEFAULT_AGENT_POLICY;
  const mode = params.mode ?? policy.defaultMode;
  const args = params.args ?? {};
  const nowFn = params.now ?? Date.now;

  const decision = evaluateAgentPolicy({
    policy,
    toolName,
    permission,
    mode,
    workspacePath: params.workspacePath ?? null,
    pathTargets: extractPathTargets(args),
    domain: extractDomain(args),
  });

  const policyHash = agentPolicyHash(policy);
  const auditBase = {
    actor: 'agent' as const,
    tool: toolName,
    runId: approvalContext?.runId ?? null,
    conversationId: approvalContext?.conversationId ?? null,
    policyHash,
  };

  // v7.36-22：能力视图之外的调用先于策略/审批拒绝（不触发 HITL、不执行工具）
  if (params.capabilityAllowedTools && !params.capabilityAllowedTools.includes(toolName)) {
    auditCritical(deps.audit, {
      ...auditBase,
      kind: 'policy_denied',
      decision: 'deny',
      reasonCode: 'CAPABILITY_NOT_ALLOWED',
    });
    return yield* deniedWithEvent(
      params,
      `工具 ${toolName} 不在当前会话能力视图内（CAPABILITY_NOT_ALLOWED），已拒绝执行。`,
    );
  }

  if (hasExplicitToolDeny(deps, toolName, assistantId)) {
    auditCritical(deps.audit, {
      ...auditBase,
      kind: 'policy_denied',
      decision: 'deny',
      reasonCode: 'EXPLICIT_DENY',
    });
    return yield* deniedWithEvent(params, `工具 ${toolName} 已被权限记录拒绝`);
  }

  if (decision.decision === 'deny') {
    const reason = decision.matchedRule
      ? `${decision.reasonCode}（${decision.matchedRule}）`
      : decision.reasonCode;
    auditCritical(deps.audit, {
      ...auditBase,
      kind: 'policy_denied',
      decision: 'deny',
      reasonCode: decision.reasonCode,
      outcome: decision.matchedRule ?? null,
    });
    return yield* deniedWithEvent(params, `工具 ${toolName} 被策略拒绝：${reason}`);
  }

  // v7.10 Task 2：在策略判定与 task grant/审批查询之间接入桌面参数策略（规范化/路径/Origin/风险）
  const desktopGate = evaluateDesktopGate(desktopGateInput(params, policy, nowFn(), deps.taskGrants ?? null));
  if (desktopGate.applicable && desktopGate.denied) {
    const reason = desktopGate.denied.matchedRule
      ? `${desktopGate.denied.reasonCode}（${desktopGate.denied.matchedRule}）`
      : desktopGate.denied.reasonCode;
    auditCritical(deps.audit, {
      ...auditBase,
      kind: 'policy_denied',
      decision: 'deny',
      reasonCode: desktopGate.denied.reasonCode,
      outcome: desktopGate.denied.matchedRule ?? null,
    });
    return yield* deniedWithEvent(params, `工具 ${toolName} 被参数策略拒绝：${reason}`);
  }
  const desktopEvaluated = desktopGate.applicable ? desktopGate : null;
  const effectiveArgsSummary = desktopEvaluated
    ? desktopEvaluated.approval.argsSummary
    : redactApprovalSummary(params.argsSummary);

  // v2.17：alwaysConfirm 工具跳过一切自动放行（full_access / 策略 allow / 持久授权）
  const requiresApproval = tool?.alwaysConfirm === true;
  let grantedByRecord: boolean;
  if (desktopEvaluated) {
    // 桌面写工具：忽略 read/tools.allow/dangerAllow/旧 task grant/持久权限；
    // 仅参数策略 allow（内置 full_access 或 Windows-MCP 只读）或匹配 ActionBinding grant 可免 HITL。
    grantedByRecord =
      !requiresApproval &&
      (desktopEvaluated.policyDecision.decision === 'allow' ||
        desktopEvaluated.matchingActionGrant !== null);
  } else {
    grantedByRecord =
      !requiresApproval &&
      (decision.decision === 'allow' ||
        !tool ||
        !deps.permissions ||
        deps.permissions.isAllowed(toolName, permission, `assistant:${assistantId}`) ||
        Boolean(taskScope && deps.taskGrants?.isLegacyGrantUsable(toolName, taskScope)));
  }
  if (grantedByRecord) {
    if (!desktopEvaluated) return { denied: false };
    return {
      denied: false,
      ...desktopGateOutcome(params, desktopEvaluated, policyHash, desktopAutoApproval(desktopEvaluated)),
    };
  }
  const approvalReason = requiresApproval
    ? 'HITL_REQUIRED'
    : desktopEvaluated
      ? desktopEvaluated.policyDecision.reasonCode
      : decision.reasonCode;

  const binding: OperationBinding = desktopEvaluated
    ? bindingFromDesktop(params, desktopEvaluated, policyHash)
    : computeOperationBinding({
        tool: toolName,
        args,
        cwd: params.workspacePath ?? null,
        policyHash,
      });
  const bindingSummary = summarizeBinding(binding, effectiveArgsSummary);

  if (
    !auditCritical(deps.audit, {
      ...auditBase,
      kind: 'approval_requested',
      decision: 'ask',
      reasonCode: approvalReason,
      binding,
      outcome: decision.matchedRule ?? null,
    })
  ) {
    return yield* deniedWithEvent(
      params,
      `审计账本不可用（AUDIT_UNAVAILABLE），工具 ${toolName} 已按安全策略拒绝。`,
    );
  }

  let auditFailed = false;
  const decisionSnapshot = buildDecisionSnapshot(params.details);
  const recordSettlement = (settlement: ConfirmationSettlement): void => {
    const ok = recordApprovalSettlement({ audit: deps.audit, auditBase, binding, decisionSnapshot, settlement });
    if (!ok) auditFailed = true;
  };

  const decisionPromise = openApprovalChannel({
    params,
    deps,
    permission,
    effectiveArgsSummary,
    bindingSummary,
    approvalReason,
    desktopEvaluated,
    recordSettlement,
  });
  yield {
    event: 'tool_confirmation_required',
    data: {
      callId,
      tool: toolName,
      permission,
      argsSummary: effectiveArgsSummary,
      ...(params.details ? { details: params.details } : {}),
      ...(desktopEvaluated ? desktopApprovalExtras(desktopEvaluated) : {}),
    },
  };
  const resolved = decisionPromise ? await decisionPromise : 'deny';
  if (resolved === 'allow') {
    if (auditFailed) {
      return yield* deniedWithEvent(
        params,
        `审计账本不可用（AUDIT_UNAVAILABLE），工具 ${toolName} 已按安全策略拒绝。`,
      );
    }
    const approved = resolveApprovedExecution({
      params,
      policy,
      policyHash,
      nowFn,
      toolName,
      args,
      binding,
      desktopEvaluated,
    });
    if (approved.kind === 'allow') return approved.result;
    auditCritical(deps.audit, {
      ...auditBase,
      kind: 'binding_drift',
      decision: 'deny',
      reasonCode: 'APPROVAL_BINDING_DRIFT',
      binding,
      outcome: approved.message,
    });
    return yield* deniedWithEvent(params, approved.message);
  }

  if (!decisionPromise) {
    auditCritical(deps.audit, {
      ...auditBase,
      kind: 'approval_denied',
      decision: 'deny',
      reasonCode: 'NO_APPROVAL_UI',
      binding,
      outcome: 'deny',
    });
  }
  return yield* deniedWithEvent(
    params,
    `工具 ${toolName} 未获得用户授权（权限级别：${permission}），用户已拒绝本次调用。请向用户说明情况。`,
  );
}
