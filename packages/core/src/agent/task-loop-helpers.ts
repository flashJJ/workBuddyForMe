import { TASK_MAX_FAILURES } from '@wbfm/shared/constants';
import {
  type TaskEventType,
  type TaskRunStatus,
  type TaskRunView,
  type TaskStepView,
  type TaskStopReason,
} from '@wbfm/shared/schemas';
import type { TaskStepActionMeta } from './desktop-action/types';
import { createTaskRunRepository } from '@wbfm/database';
import type { ServiceDeps } from '../services/base/deps';
import type { TaskLoopEvent } from './control';
import type { TaskPlanDecision } from './types';
import type { TaskEvidenceSummary, TaskKind, TaskOutcomeKind } from './loop/task-evidence';

export * from './loop/task-loop-observe';
/** 主循环可变状态（事件/收尾/护栏闭包共享）；desktopRecoveryUsed=v7.10 有界只读恢复是否已用 */
export interface TaskLoopState {
  run: TaskRunView;
  stepIndex: number;
  consecutiveFailures: number;
  /** 零检索即收尾的强制纠正已用次数（≤ MANDATORY_RETRIEVAL_GRACE） */
  correctionViolations: number;
  /** v7.36：任务类型（缺省由循环入口按工具白名单解析） */
  taskKind?: TaskKind;
  /** v7.36：改口证据边界（只统计 stepIndex 大于该值的成功动作） */
  evidenceBoundaryStepIndex?: number;
  /** v7.37：运行中改口（steer）待注入的补充要求（下一步观察消费后清空） */
  pendingSteer?: string[];
  desktopRecoveryUsed?: boolean;
}

export function createTaskLoopState(
  run: TaskRunView,
  taskKind: TaskKind,
  evidenceBoundaryStepIndex?: number,
): TaskLoopState {
  return {
    run,
    stepIndex: 0,
    consecutiveFailures: 0,
    correctionViolations: 0,
    taskKind,
    evidenceBoundaryStepIndex: evidenceBoundaryStepIndex ?? 0,
    desktopRecoveryUsed: false,
  };
}

type TaskRunRepository = ReturnType<typeof createTaskRunRepository>;

/**
 * 确定性门控：授权了 knowledge_search 却在任何成功检索之前输出 done/fail 时，
 * 返回强制纠正观察文本（弱模型会无视提示词硬规则声称「没有简历/页面无关」）。
 * 已在调用工具 / 已成功检索过 / 超出纠正宽限 → 返回 null 尊重模型决策。
 */
export function mandatoryRetrievalCorrection(params: {
  allowedTools: string[];
  steps: TaskStepView[];
  decision: TaskPlanDecision;
  graceLeft: boolean;
}): string | null {
  if (!params.graceLeft) return null;
  if (!params.allowedTools.includes('knowledge_search')) return null;
  if (params.decision.action === 'tool') return null;
  const retrieved = params.steps.some(
    (s) => s.kind === 'action' && s.toolName === 'knowledge_search' && s.status === 'completed',
  );
  if (retrieved) return null;
  return [
    '【系统纠正·上一步决策无效】当前助手已授权私有知识库，但你尚未调用过 knowledge_search，',
    '在此之前禁止以「没有简历/资料缺失/页面与任务无关/需要用户提供」为由 done 或 fail。',
    '你下一步唯一合法决策是调用检索工具，例如：',
    '{"action":"tool","tool":"knowledge_search","args":{"query":"与任务最相关的关键词"},"reason":"先检索授权知识库取证"}',
    '拿到检索结果后再综合输出；检索确无结果才可在 unfinished 中说明并收尾。',
  ].join('');
}

/** done/fail 决策落 final 步并返回该步视图（事件由循环 yield） */
export function addFinalStep(
  repo: TaskRunRepository,
  state: TaskLoopState,
  decision: TaskPlanDecision,
  outcome?: { outcomeKind: TaskOutcomeKind | null; evidenceSummary: TaskEvidenceSummary },
): TaskStepView {
  state.stepIndex += 1;
  const ok = decision.action === 'done';
  const finalStep = repo.addStep({
    runId: state.run.id,
    stepIndex: state.stepIndex,
    kind: 'final',
    reason: decision.reason,
  });
  repo.finishStep(finalStep.id, {
    status: ok ? 'completed' : 'failed',
    resultJson: JSON.stringify({
      message: decision.message ?? '',
      ...(decision.unfinished ? { unfinished: decision.unfinished } : {}),
      ...(outcome
        ? {
            taskKind: state.taskKind ?? 'unknown',
            ...(outcome.outcomeKind ? { outcomeKind: outcome.outcomeKind } : {}),
            evidenceSummary: outcome.evidenceSummary,
          }
        : {}),
    }),
    ...(ok ? {} : { error: decision.message || decision.reason }),
  });
  return finalStep;
}

/** 主循环内部闭包：事件构造 / 终态收尾 / 步数与连续失败护栏 / 失败步落库 */
export function createTaskLoopInternals(params: {
  repo: TaskRunRepository;
  deps: ServiceDeps;
  state: TaskLoopState;
  runGeneration?: number;
}) {
  const { repo, deps, state } = params;
  const taskEvent = (
    type: TaskEventType,
    step?: TaskStepView,
    actionMeta?: TaskStepActionMeta,
  ): TaskLoopEvent => ({
    event: 'task',
    data: {
      type,
      runId: state.run.id,
      conversationId: state.run.conversationId,
      run: state.run,
      ...(step ? { step } : {}),
      ...(actionMeta ?? {}),
    },
  });
  const stepStarted = (step: TaskStepView, actionMeta?: TaskStepActionMeta) =>
    taskEvent('step_started', step, actionMeta);
  const stepFinished = (stepId: string, actionMeta?: TaskStepActionMeta) => {
    const fresh = repo.listSteps(state.run.id).find((s) => s.id === stepId);
    return fresh ? taskEvent('step_finished', fresh, actionMeta) : null;
  };
  const finalize = (status: TaskRunStatus, stopReason: TaskStopReason) => {
    const updated = repo.updateRunStatus(state.run.id, status, stopReason) ?? state.run;
    if (params.runGeneration === undefined) deps.taskGrants?.clear(state.run.id);
    else deps.taskGrants?.clearRun(state.run.id, params.runGeneration);
    return { run: updated, event: { event: 'task', data: { type: 'run_finished', runId: updated.id, conversationId: updated.conversationId, run: updated } } as TaskLoopEvent };
  };
  const checkLimits = (): { run: TaskRunView; event: TaskLoopEvent } | null => {
    if (state.consecutiveFailures >= TASK_MAX_FAILURES) return finalize('failed', 'max_failures');
    if (state.run.stepCount >= state.run.maxSteps) return finalize('stopped', 'max_steps');
    return null;
  };
  const failStep = (reason: string, error: string) => {
    state.stepIndex += 1;
    const s = repo.addStep({ runId: state.run.id, stepIndex: state.stepIndex, kind: 'action', reason });
    repo.finishStep(s.id, { status: 'failed', error });
    return s;
  };
  const afterFail = () => {
    state.consecutiveFailures += 1;
    state.run = repo.incrementRunCounters(state.run.id, { failed: true }) ?? state.run;
    return checkLimits();
  };
  return { taskEvent, stepStarted, stepFinished, finalize, checkLimits, failStep, afterFail };
}
