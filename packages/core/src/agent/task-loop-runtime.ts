import type { TaskRunView } from '@wbfm/shared/schemas';
import { DEFAULT_AGENT_POLICY, canonicalJson } from '@wbfm/shared/schemas';
import type { TaskRunRepository } from '@wbfm/database';
import type { TaskLoopEvent, TaskLoopParams } from './control';
import type { ServiceDeps } from '../services/base/deps';
import type { ToolRuntime } from '../tools/tool-runtime';
import type { ToolContext, ToolResult } from '../tools/types';
import { createRuntimeLimits, type RuntimeLimits } from './runtime-limits';
import { sys } from '../i18n/system-text';
import type { TaskLoopState } from './task-loop-helpers';
import type { DesktopObservationBinder } from './desktop-action/observation';
import { updateTaskLoopObservation } from './desktop-action/observation';

/** v7.10 Task 5：结果未知的写调用禁止自动重放（同工具+同规范化参数键） */
export class TaskLoopWriteFence {
  private readonly uncertain = new Set<string>();

  blocked(toolName: string, args: unknown): boolean {
    return this.uncertain.has(this.key(toolName, args));
  }

  record(toolName: string, args: unknown, result: ToolResult): boolean {
    if (!result.outcomeUnknown) return false;
    this.uncertain.add(this.key(toolName, args));
    return true;
  }

  private key(toolName: string, args: unknown): string {
    try {
      return `${toolName}:${canonicalJson(args ?? {})}`;
    } catch {
      return `${toolName}:${JSON.stringify(args ?? {})}`;
    }
  }
}

/** TaskLoop：观察快照更新 + outcomeUnknown 写调用围栏 + 审计落账（外迁守 300 行门禁） */
export function recordTaskLoopActionResult(input: {
  binder: DesktopObservationBinder;
  fence: TaskLoopWriteFence;
  deps: Pick<ServiceDeps, 'audit'>;
  runId: string;
  toolName: string;
  args: unknown;
  result: ToolResult;
  /** 桌面写动作已由 task-action-flow 审计 action_outcome_unknown，避免重复落账 */
  desktopAudited?: boolean;
}): void {
  updateTaskLoopObservation(input.binder, input.toolName, input.result);
  if (!input.fence.record(input.toolName, input.args, input.result)) return;
  if (input.desktopAudited) return;
  try {
    input.deps.audit?.safeAppend({
      kind: 'action_outcome_unknown',
      actor: 'agent',
      runId: input.runId,
      tool: input.toolName,
      reasonCode: 'OUTCOME_UNKNOWN',
      outcome: 'outcome_unknown',
    });
  } catch {
    // 审计失败不阻断动作收尾
  }
}

/** TaskLoop：观察步落库记录构造（外迁守 300 行门禁） */
export function createObserveStep(
  repo: Pick<TaskRunRepository, 'addStep'>,
  state: TaskLoopState,
  observeMode: 'screen' | 'tool' | undefined,
  pendingCorrection: string | undefined,
) {
  return repo.addStep({
    runId: state.run.id,
    stepIndex: state.stepIndex,
    kind: 'observe',
    reason: pendingCorrection
      ? sys('agentTrace.step.retrievalCorrection')
      : observeMode === 'tool'
        ? sys('agentTrace.step.toolObserve')
        : sys('agentTrace.step.screenObserve'),
  });
}

/** v7.10 Task 4：TaskLoop 工具上下文装配（外迁守行数门禁） */
export function createTaskLoopToolContext(deps: ServiceDeps, params: TaskLoopParams): ToolContext {
  return {
    ...createToolGovernanceContext(deps, params.run.id),
    signal: params.signal,
    knowledgeBaseIds: params.knowledgeBaseIds ?? [],
    visionCapable: params.visionCapable,
    retrieve: params.retrieve ?? (async () => []),
  };
}

/** v2.13 M4：任务循环的运行时限额 / 工具目录装配（外迁守行数门禁） */

type StoppedFinalize = (
  status: 'stopped',
  reason: 'policy_limit',
) => { run: TaskRunView; event: TaskLoopEvent };

export function createRunRuntimeLimits(
  deps: Pick<ServiceDeps, 'agentPolicy'>,
  run: TaskRunView,
): RuntimeLimits {
  return createRuntimeLimits({
    policy: deps.agentPolicy?.() ?? DEFAULT_AGENT_POLICY,
    startedAtMs: Date.parse(run.createdAt),
  });
}

export function buildToolCatalog(
  runtime: Pick<ToolRuntime, 'resolveTool'>,
  allowedTools: string[],
): string[] {
  return allowedTools
    .map((name) => {
      const resolved = runtime.resolveTool(name);
      return resolved ? `${name}：${resolved.tool.description}` : null;
    })
    .filter((entry): entry is string => Boolean(entry));
}

export function createToolGovernanceContext(
  deps: Pick<ServiceDeps, 'agentPolicy' | 'audit'>,
  runId: string,
) {
  return {
    runId,
    ...(deps.agentPolicy ? { policyDomains: deps.agentPolicy().domains } : {}),
    ...(deps.audit
      ? {
          governanceAudit: (input: { kind: 'policy_denied'; tool: string; reasonCode: string; outcome?: string }) => {
            deps.audit!.safeAppend({ actor: 'agent', ...input });
          },
        }
      : {}),
  };
}

export function createTaskLoopRuntime(input: {
  deps: Pick<ServiceDeps, 'agentPolicy'>;
  runtime: Pick<ToolRuntime, 'resolveTool'>;
  allowedTools: string[];
  run: TaskRunView;
  subtaskBrief?: string;
  subtaskAcceptance?: string[];
}) {
  return {
    toolCatalog: buildToolCatalog(input.runtime, input.allowedTools),
    subtaskContext: input.subtaskBrief
      ? { brief: input.subtaskBrief, acceptance: input.subtaskAcceptance ?? [] }
      : undefined,
    runtimeLimits: createRunRuntimeLimits(input.deps, input.run),
  };
}

/** 限额终止：写失败步骤（可选）→ 终态 stopped/policy_limit */
export async function* stopForPolicyLimit(input: {
  repo: Pick<TaskRunRepository, 'finishStep'>;
  finalize: StoppedFinalize;
  actionStepId?: string;
  error?: string;
}): AsyncGenerator<TaskLoopEvent, TaskRunView> {
  if (input.actionStepId) {
    input.repo.finishStep(input.actionStepId, {
      status: 'failed',
      error: input.error ?? '策略限额',
    });
  }
  const fin = input.finalize('stopped', 'policy_limit');
  yield fin.event;
  return fin.run;
}
