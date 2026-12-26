import type { TaskStepView } from '@wbfm/shared/schemas';

/** v7.36：任务结果类型（final 步 resultJson.outcomeKind） */
export type TaskOutcomeKind = 'executed' | 'answered' | 'qa';
/** v7.36：任务类型；unknown 保守模式仅记录证据摘要，不降级状态 */
export type TaskKind = 'execution' | 'qa' | 'unknown';

export interface TaskEvidenceSummary {
  boundaryStepIndex: number;
  successfulActionCount: number;
  /** 去重保序的成功工具名，最多 5 个；不包含参数/结果正文 */
  successfulTools: string[];
  lastSuccessfulTool: string | null;
  lastSuccessfulStepIndex: number | null;
  hasActionEvidence: boolean;
}

const MAX_EVIDENCE_TOOLS = 5;

/** 聚合指定指令边界内的成功 action 步作为执行证据（纯函数） */
export function collectTaskEvidence(
  steps: TaskStepView[],
  options: { boundaryStepIndex?: number; observeToolName?: string } = {},
): TaskEvidenceSummary {
  const boundaryStepIndex = options.boundaryStepIndex ?? 0;
  const successfulTools: string[] = [];
  let successfulActionCount = 0;
  let lastSuccessfulTool: string | null = null;
  let lastSuccessfulStepIndex: number | null = null;

  for (const step of steps) {
    if (step.kind !== 'action' || step.status !== 'completed') continue;
    if (step.stepIndex <= boundaryStepIndex) continue;
    const toolName = step.toolName?.trim();
    if (!toolName) continue;
    if (options.observeToolName && toolName === options.observeToolName) continue;
    successfulActionCount += 1;
    lastSuccessfulTool = toolName;
    lastSuccessfulStepIndex = step.stepIndex;
    if (successfulTools.length < MAX_EVIDENCE_TOOLS && !successfulTools.includes(toolName)) {
      successfulTools.push(toolName);
    }
  }

  return {
    boundaryStepIndex,
    successfulActionCount,
    successfulTools,
    lastSuccessfulTool,
    lastSuccessfulStepIndex,
    hasActionEvidence: successfulActionCount > 0,
  };
}

/**
 * v7.36 D-2：显式 taskKind 优先；缺省按工具白名单推导：
 * - 含非只读工具（写/桌面动作/命令等）→ execution；
 * - 全部只读且 observeMode=tool → qa；
 * - 其余（空白名单/screen 只读等无法确认）→ unknown（保守不降级）。
 */
export function resolveTaskKind(params: {
  explicit?: 'execution' | 'qa';
  observeMode?: 'screen' | 'tool';
  allowedTools: string[];
  isReadOnlyTool: (name: string) => boolean;
}): TaskKind {
  if (params.explicit === 'execution' || params.explicit === 'qa') return params.explicit;
  if (params.allowedTools.length === 0) return 'unknown';
  if (params.allowedTools.some((name) => !params.isReadOnlyTool(name))) return 'execution';
  if ((params.observeMode ?? 'screen') === 'tool') return 'qa';
  return 'unknown';
}

/** v7.36 D-1：结果类型判定；unknown 且无证据返回 null（保留 completed，不降级） */
export function resolveTaskOutcomeKind(
  taskKind: TaskKind,
  evidence: TaskEvidenceSummary,
): TaskOutcomeKind | null {
  if (taskKind === 'qa') return 'qa';
  if (taskKind === 'execution') return evidence.hasActionEvidence ? 'executed' : 'answered';
  return evidence.hasActionEvidence ? 'executed' : null;
}
