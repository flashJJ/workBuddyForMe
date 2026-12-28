/**
 * v7.22：工具审批流适配（决策快照、结算审计、审批登记与批准后绑定校验）。
 * 从 tool-permission-gate.ts 抽出，保持门控主流程聚焦策略/桌面参数判定。
 */
import { randomUUID } from 'node:crypto';
import type { OperationBinding } from '@wbfm/shared/schemas';
import { assertBindingMatches, auditCritical, computeOperationBinding } from '../../../governance/index';
import type { ServiceDeps } from '../../../services/base/deps';
import type { ConfirmationDecision, ConfirmationSettlement } from '../../../services/task/pending-confirmations';
import type { DesktopGateEvaluated } from './desktop-gate';
import {
  desktopApprovalExtras,
  desktopGateOutcome,
  pendingConfirmationMeta,
  recomputeDesktopBinding,
} from './gate-desktop-binding';
import type { ToolConfirmationDetails, ToolGateParams, ToolGateResult } from '../tool-gate-types';

interface GateAuditBase {
  actor: 'agent';
  tool: string;
  runId: string | null;
  conversationId: string | null;
  policyHash: string;
}

/** v2.30：能力安装的 allow/deny 决策附带目录快照（仅字符串，不新增字段/表） */
export function buildDecisionSnapshot(details: ToolConfirmationDetails | undefined): string | null {
  return details
    ? `${details.catalogId}@${details.version} · 来源 ${details.source} · effects ${
        details.effects.length > 0 ? details.effects.join('、') : '无'
      }`
    : null;
}

/** 审批结算回写审计：返回 false 表示审计不可用（调用方按 fail-closed 拒绝）。 */
export function recordApprovalSettlement(input: {
  audit: ServiceDeps['audit'];
  auditBase: GateAuditBase;
  binding: OperationBinding;
  decisionSnapshot: string | null;
  settlement: ConfirmationSettlement;
}): boolean {
  const { auditBase, binding, decisionSnapshot, settlement } = input;
  const kind =
    settlement === 'allow'
      ? 'approval_granted'
      : settlement === 'timeout'
        ? 'approval_timeout'
        : 'approval_denied';
  const reasonCode =
    settlement === 'timeout'
      ? 'APPROVAL_TIMEOUT'
      : settlement === 'abort'
        ? 'APPROVAL_ABORTED'
        : null;
  const outcome =
    decisionSnapshot && (settlement === 'allow' || settlement === 'deny')
      ? `${settlement} · ${decisionSnapshot}`
      : settlement;
  return auditCritical(input.audit, {
    ...auditBase,
    kind,
    decision: settlement === 'allow' ? 'allow' : 'deny',
    reasonCode,
    binding,
    outcome,
  });
}

/** 挂起确认 + 审批中心登记（两者共享同一结算回调与绑定摘要）。 */
export function openApprovalChannel(input: {
  params: ToolGateParams;
  deps: ServiceDeps;
  permission: ToolGateParams['permission'];
  effectiveArgsSummary: string;
  bindingSummary: string;
  approvalReason: string;
  desktopEvaluated: DesktopGateEvaluated | null;
  recordSettlement: (settlement: ConfirmationSettlement) => void;
}): Promise<ConfirmationDecision> | null {
  const { params, deps } = input;
  // 始终写入服务端真实工具/助手/任务作用域；客户端确认只读元数据做校验，不能篡改授权目标
  const confirmMeta = {
    toolName: params.toolName,
    assistantId: params.assistantId,
    ...(params.taskScope ? { taskScope: params.taskScope } : {}),
    ...(params.approvalContext?.conversationId
      ? { conversationId: params.approvalContext.conversationId }
      : {}),
    ...(input.desktopEvaluated ? pendingConfirmationMeta(params, input.desktopEvaluated) : {}),
  };
  const decisionPromise = deps.confirmations
    ? deps.confirmations.request(params.callId, params.signal, input.recordSettlement, confirmMeta)
    : null;
  const conversationId = params.approvalContext?.conversationId ?? null;
  const approval = deps.confirmations && deps.approvals
    ? deps.approvals.register(
        {
          // v7.70：审批 id 全局唯一，避免并发会话相同 callId 在审批收件箱互相覆盖
          id: `tool:${params.callId}:${randomUUID()}`,
          source: 'tool',
          title: `工具授权：${params.toolName}`,
          tool: params.toolName,
          permission: input.permission,
          argsSummary: input.effectiveArgsSummary,
          bindingSummary: input.bindingSummary,
          policyReason: input.approvalReason,
          ...(input.desktopEvaluated ? desktopApprovalExtras(input.desktopEvaluated) : {}),
          runId: params.approvalContext?.runId ?? null,
          conversationId,
          deepLink: params.approvalContext?.deepLink ?? '/approvals',
        },
        (decisionInput) => {
          deps.confirmations?.resolve(
            params.callId,
            decisionInput.action,
            conversationId ?? undefined,
          );
        },
      )
    : null;
  if (decisionPromise && approval) void decisionPromise.finally(() => approval.remove());
  return decisionPromise;
}

type ApprovedExecution =
  | { kind: 'allow'; result: ToolGateResult }
  | { kind: 'binding-drift'; message: string };

/** 用户放行后按当前实际参数重算绑定并校验；漂移则返回原因由调用方记账拒绝。 */
export function resolveApprovedExecution(input: {
  params: ToolGateParams;
  policy: NonNullable<ToolGateParams['policy']>;
  policyHash: string;
  nowFn: () => number;
  toolName: string;
  args: unknown;
  binding: OperationBinding;
  desktopEvaluated: DesktopGateEvaluated | null;
}): ApprovedExecution {
  const { params, toolName, args, binding, desktopEvaluated } = input;
  try {
    if (desktopEvaluated) {
      const current = recomputeDesktopBinding(params, input.policy, input.policyHash, input.nowFn());
      assertBindingMatches(binding, current.binding);
      return {
        kind: 'allow',
        result: {
          denied: false,
          ...desktopGateOutcome(params, current.evaluated, input.policyHash, { kind: 'hitl', decision: 'allow' }),
        },
      };
    }
    const actual = computeOperationBinding({
      tool: toolName,
      args,
      cwd: params.workspacePath ?? null,
      policyHash: input.policyHash,
    });
    assertBindingMatches(binding, actual);
    return { kind: 'allow', result: { denied: false } };
  } catch (error) {
    return { kind: 'binding-drift', message: error instanceof Error ? error.message : '审批绑定已变化' };
  }
}
