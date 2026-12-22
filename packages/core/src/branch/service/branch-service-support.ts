/**
 * v7.22：分支服务辅助（结算/取消终态/准入校验，从 branch-service.ts 抽出）。
 * 保持原分支服务的行为与错误文案不变。
 */
import { ApiError } from '@wbfm/shared/errors';
import type { PatchBranchInput } from '@wbfm/database';
import type {
  BranchEvidence,
  BranchLimits,
  BranchStatus,
  ConversationBranch,
} from '@wbfm/shared/types';
import type { BranchEventRecorder } from '../branch-events';
import {
  BRANCH_REJECTION_TEXT,
  evaluateBranchAdmission,
  type BranchTree,
} from '../branch-limits';
import type { BranchRunResult } from '../branch-runner';

export type BranchFinalStatus = BranchRunResult['status'] | 'budget_exceeded';

export interface BranchPatchRepo {
  get(id: string): ConversationBranch | null;
  patch(id: string, patch: PatchBranchInput): ConversationBranch | null;
}

export interface BranchEvidenceFor {
  (branch: ConversationBranch, result: BranchRunResult, status?: BranchFinalStatus): BranchEvidence;
}

/** 结算时熔断：成功结果若使会话树越过 Token 上限，改判预算超限（v2.22）。 */
export function resolveFinalOutcome(
  result: BranchRunResult,
  limits: BranchLimits,
  usage: { usedTokens: number; reservedTokens: number },
): { status: BranchFinalStatus; reason: string | null } {
  const breached =
    result.status === 'succeeded' &&
    usage.usedTokens + usage.reservedTokens > limits.maxTreeTokens;
  const status: BranchFinalStatus = breached ? 'budget_exceeded' : result.status;
  const reason = breached
    ? `会话树 Token 超限：已用 ${usage.usedTokens} / 上限 ${limits.maxTreeTokens}`
    : result.status === 'failed'
      ? result.errorMessage ?? '分支运行失败'
      : result.status === 'cancelled'
        ? '分支已取消'
        : null;
  return { status, reason };
}

export function finalizeBranchRun(input: {
  branchId: string;
  result: BranchRunResult;
  repo: BranchPatchRepo;
  events: BranchEventRecorder;
  readLimits: () => BranchLimits;
  treeUsage: (rootConversationId: string) => {
    usedTokens: number;
    reservedTokens: number;
    activeCount: number;
  };
  evidenceFor: BranchEvidenceFor;
}): void {
  const branch = input.repo.get(input.branchId);
  if (!branch) return;
  const { status, reason } = resolveFinalOutcome(
    input.result,
    input.readLimits(),
    input.treeUsage(branch.rootConversationId),
  );
  const evidence = input.evidenceFor(branch, input.result, status);
  const updated = input.repo.patch(input.branchId, {
    status,
    statusReason: reason,
    evidence,
    reservedTokens: 0,
    endedAt: new Date().toISOString(),
  });
  if (!updated) return;
  input.events.status(updated, status, reason);
  input.events.returned(updated, status, evidence, reason);
}

/** 分支启动准入：running+waiting 计入并发，排队分支集中启动时需复检。 */
export function assertBranchConcurrency(
  usage: { activeCount: number },
  limits: BranchLimits,
): void {
  if (usage.activeCount >= limits.maxConcurrent) {
    throw ApiError.validation(`分支准入拒绝：${BRANCH_REJECTION_TEXT.BRANCH_CONCURRENCY_EXCEEDED}`);
  }
}

/** 创建分支准入：环 → 深度 → 子节点 → 并发 → 预算。 */
export function assertBranchCreateAdmission(input: {
  tree: BranchTree;
  limits: BranchLimits;
  usage: { activeCount: number; usedTokens: number; reservedTokens: number };
  childCount: number;
}): void {
  const admission = evaluateBranchAdmission(
    {
      ancestorIds: input.tree.ancestorIds,
      childConversationId: 'pending',
      depth: input.tree.depth,
      activeCount: input.usage.activeCount,
      childCount: input.childCount,
      usedTokens: input.usage.usedTokens,
      reservedTokens: input.usage.reservedTokens,
    },
    input.limits,
  );
  if (!admission.ok) {
    throw ApiError.validation(`分支准入拒绝：${BRANCH_REJECTION_TEXT[admission.code]}`);
  }
}

/** 无运行结果终态取消：写回传证据，父会话不再「静默结束」。 */
export function cancelTerminalBranch(input: {
  id: string;
  repo: BranchPatchRepo;
  events: BranchEventRecorder;
  evidenceFor: BranchEvidenceFor;
}): ConversationBranch {
  const reason = '分支已取消';
  const cancelled = input.repo.patch(input.id, {
    status: 'cancelled' as BranchStatus,
    statusReason: reason,
    reservedTokens: 0,
    endedAt: new Date().toISOString(),
  })!;
  // v2.22：无运行结果的终态也写回传，父会话不再「静默结束」
  const empty: BranchRunResult = {
    status: 'cancelled',
    content: '',
    usage: null,
    errorCode: null,
    errorMessage: null,
  };
  const evidence = input.evidenceFor(cancelled, empty, 'cancelled');
  const withEvidence = input.repo.patch(input.id, { evidence })!;
  input.events.status(withEvidence, 'cancelled', reason);
  input.events.returned(withEvidence, 'cancelled', evidence, reason);
  return withEvidence;
}
