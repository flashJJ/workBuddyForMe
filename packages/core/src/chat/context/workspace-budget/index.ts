import { estimateTokens, truncateToTokens } from '../context-budget';

/**
 * v5.3 记忆配额分配：约束 > 已验证规则 > 结构化记忆 > dashboard/目录 > 工作区片段。
 * 只做 token 裁剪，不改变注入顺序。
 */
export interface WorkspaceBudgetInput {
  memoryCap: number;
  constraintBlock?: string | null;
  rulesBlock?: string | null;
  memoryBlock?: string | null;
  workspaceBlock?: string | null;
  workspaceSnippetsBlock?: string | null;
}

export interface WorkspaceBudgetResult {
  constraintBlock: string | null;
  rulesBlock: string | null;
  memoryBlock: string | null;
  workspaceBlock: string | null;
  workspaceSnippetsBlock: string | null;
}

export function applyWorkspaceBudget(input: WorkspaceBudgetInput): WorkspaceBudgetResult {
  const constraintBlock = truncateToTokens(
    input.constraintBlock ?? '',
    Math.floor(input.memoryCap / 2),
  );
  let left = Math.max(0, input.memoryCap - estimateTokens(constraintBlock));
  const rulesBlock = input.rulesBlock
    ? truncateToTokens(input.rulesBlock, Math.min(Math.floor(input.memoryCap / 2), left))
    : null;
  left = Math.max(0, left - estimateTokens(rulesBlock ?? ''));
  const memoryBlock = input.memoryBlock ? truncateToTokens(input.memoryBlock, left) : null;
  left = Math.max(0, left - estimateTokens(memoryBlock ?? ''));
  const workspaceBlock = input.workspaceBlock
    ? truncateToTokens(input.workspaceBlock, Math.min(400, left))
    : null;
  left = Math.max(0, left - estimateTokens(workspaceBlock ?? ''));
  const workspaceSnippetsBlock = input.workspaceSnippetsBlock
    ? truncateToTokens(input.workspaceSnippetsBlock, Math.min(400, left))
    : null;
  return { constraintBlock, rulesBlock, memoryBlock, workspaceBlock, workspaceSnippetsBlock };
}
