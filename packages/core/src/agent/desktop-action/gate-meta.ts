import type { ToolGateResult } from '../../chat/tools/tool-permission-gate';
import type { DesktopActionGateMeta } from './types';

/** 门控放行结果 → 执行链元数据（不含 ticketId；缺 ActionRequest 时返回 null） */
export function desktopGateMetaFromGate(gate: ToolGateResult): DesktopActionGateMeta | null {
  if (!gate.actionRequest || !gate.actionPolicyDecision) return null;
  return {
    actionRequest: gate.actionRequest,
    actionPolicyDecision: gate.actionPolicyDecision,
    ...(gate.approvalBinding ? { approvalBinding: gate.approvalBinding } : {}),
    ...(gate.actionApproval ? { actionApproval: gate.actionApproval } : {}),
    ...(gate.actionTargetSummary ? { targetSummary: gate.actionTargetSummary } : {}),
    ...(gate.actionNormalized
      ? { normalizedRoute: gate.actionNormalized.route, normalizedArgs: gate.actionNormalized.normalized }
      : {}),
  };
}
