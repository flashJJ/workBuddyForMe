import type { TaskRunStatus, TaskRunView, TaskStopReason, TaskStepView } from '@wbfm/shared/schemas';
import type { TaskRunRepository } from '@wbfm/database';
import type { TaskLoopEvent } from '../control';
import type { ObserveStepData, TaskLoopState } from '../task-loop-helpers';
import { addFinalStep } from '../task-loop-helpers';
import type { TaskPlanDecision, TaskPlannerInput } from '../types';
import { collectTaskEvidence, resolveTaskOutcomeKind } from './task-evidence';

type FinalizeFn = (
  status: TaskRunStatus,
  stopReason: TaskStopReason,
) => { event: TaskLoopEvent; run: TaskRunView };
type LimitOutcome = { event: TaskLoopEvent; run: TaskRunView };

/** 急停收尾：发 run_finished 并以同一运行视图返回 */
export function* finishStoppedByUser(finalize: FinalizeFn): Generator<TaskLoopEvent, TaskRunView> {
  const fin = finalize('stopped', 'user_stop');
  yield fin.event;
  return fin.run;
}

/** 观察步落库载荷：仅携带出现的错误/截图字段 */
export function buildObserveFinishPayload(observed: ObserveStepData) {
  return {
    status: observed.status,
    resultJson: observed.resultJson,
    ...(observed.error ? { error: observed.error } : {}),
    durationMs: observed.durationMs,
    ...(observed.screenshotPath ? { screenshotPath: observed.screenshotPath } : {}),
  };
}

/** 决策输入装配：可选上下文按存在性展开，缺省字段保持缺省 */
export function buildTaskDecisionInput(input: {
  goal: string;
  steps: TaskPlannerInput['steps'];
  observation: TaskPlannerInput['observation'];
  allowedTools: string[];
  observeMode: 'screen' | 'tool';
  subtaskContext: TaskPlannerInput['subtask'];
  knowledgeBaseNames?: string[];
  toolCatalog: string[];
  maxSteps: number;
  contextBlock?: string;
}): TaskPlannerInput {
  return {
    goal: input.goal,
    steps: input.steps,
    observation: input.observation,
    allowedTools: input.allowedTools,
    observeMode: input.observeMode,
    ...(input.subtaskContext ? { subtask: input.subtaskContext } : {}),
    ...(input.knowledgeBaseNames?.length ? { knowledgeBaseNames: input.knowledgeBaseNames } : {}),
    toolCatalog: input.toolCatalog,
    maxSteps: input.maxSteps,
    ...(input.contextBlock ? { contextBlock: input.contextBlock } : {}),
  };
}

/** 完成/失败决策：落 final 步、发步事件与终态事件，返回终态运行视图 */
export function* finishByDecision(input: {
  repo: TaskRunRepository;
  state: TaskLoopState;
  decision: TaskPlanDecision;
  stepStarted: (step: TaskStepView) => TaskLoopEvent;
  stepFinished: (stepId: string) => TaskLoopEvent | null;
  finalize: FinalizeFn;
}): Generator<TaskLoopEvent, TaskRunView> {
  const done = input.decision.action === 'done';
  const evidence = done
    ? collectTaskEvidence(input.repo.listSteps(input.state.run.id), {
        boundaryStepIndex: input.state.evidenceBoundaryStepIndex ?? 0,
      })
    : null;
  const outcomeKind = done
    ? resolveTaskOutcomeKind(input.state.taskKind ?? 'unknown', evidence!)
    : null;
  const finalStep = addFinalStep(
    input.repo,
    input.state,
    input.decision,
    done ? { outcomeKind, evidenceSummary: evidence! } : undefined,
  );
  yield input.stepStarted(finalStep);
  const finalFinished = input.stepFinished(finalStep.id);
  if (finalFinished) yield finalFinished;
  const fin = done
    ? outcomeKind === 'answered'
      ? input.finalize('stopped', 'answered')
      : input.finalize('completed', 'completed')
    : input.finalize('failed', 'error');
  yield fin.event;
  return fin.run;
}

/** 动作步失败：落库 + 步完成事件（若有），再推进连续失败计数并返回护栏结果 */
export function* failActionStep(input: {
  repo: Pick<TaskRunRepository, 'finishStep'>;
  stepId: string;
  error: string;
  stepFinished: (stepId: string) => TaskLoopEvent | null;
  afterFail: () => LimitOutcome | null;
}): Generator<TaskLoopEvent, LimitOutcome | null> {
  input.repo.finishStep(input.stepId, { status: 'failed', error: input.error });
  const finished = input.stepFinished(input.stepId);
  if (finished) yield finished;
  return input.afterFail();
}
