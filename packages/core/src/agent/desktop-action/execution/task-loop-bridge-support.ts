/** TaskLoop 桌面动作桥接类型与步骤收尾辅助（批次 23 从 task-loop-bridge.ts 外提，守 260 行预警） */
import type { TaskRunRepository, TaskStepDispatchEnvelope } from '@wbfm/database';
import type { TaskStepView } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../../services/base/deps';
import type { Tool, ToolContext, ToolResult } from '../../../tools/types';
import type { ToolGateResult } from '../../../chat/tools/tool-permission-gate';
import { STEP_RESULT_MAX_CHARS, type TaskLoopState } from '../../task-loop-helpers';
import type { TaskPlanDecision } from '../../types';
import type { DesktopActionStepSummary } from '../step-summary';
import type {
  DesktopActionBeforeDispatch,
  DesktopActionGateMeta,
  DesktopActionRuntime,
  TaskLoopDesktopTarget,
  TaskStepActionMeta,
} from '../types';

export interface RunTaskLoopDesktopToolInput {
  deps: ServiceDeps;
  tool: Tool;
  rawArgs: unknown;
  toolCtx: ToolContext;
  gate: DesktopActionGateMeta;
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  runtime?: DesktopActionRuntime | null;
  desktopTarget?: TaskLoopDesktopTarget;
  signal?: AbortSignal;
  isStopped: () => boolean;
  remainingSteps: number;
  recoveryUsed: boolean;
  beforeDispatch?: DesktopActionBeforeDispatch;
}

export interface ExecuteTaskLoopActionInput {
  deps: ServiceDeps;
  toolName: string;
  tool: Tool;
  rawArgs: unknown;
  toolCtx: ToolContext;
  gate: ToolGateResult;
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  runtime?: DesktopActionRuntime | null;
  desktopTarget?: TaskLoopDesktopTarget;
  signal?: AbortSignal;
  isStopped: () => boolean;
  remainingSteps: number;
  recoveryUsed: boolean;
  /** TaskLoop 提交点持久化（fetch 前写入 task_steps dispatched 信封） */
  dispatchMarker?: { repo: Pick<TaskRunRepository, 'markStepDispatched'>; stepId: string };
}

export interface ExecuteTaskLoopActionResult {
  result: ToolResult;
  desktopStep: DesktopActionStepSummary | null;
  recoveryConsumed: boolean;
  dispatchEnvelope: TaskStepDispatchEnvelope | null;
}

/** 传入 repo.finishStep 的步骤收尾数据（resultJson 含 ActionRequest/target 摘要/验证结果，不含 ticketId） */
export function buildTaskLoopStepFinish(
  result: ToolResult,
  desktopStep: DesktopActionStepSummary | null,
  durationMs: number,
  maxChars: number,
  dispatchEnvelope?: TaskStepDispatchEnvelope | null,
): {
  status: 'completed' | 'failed';
  resultJson: string;
  error?: string;
  durationMs: number;
  citations?: ToolResult['citations'];
} {
  return {
    status: result.ok ? 'completed' : 'failed',
    resultJson: JSON.stringify({
      summary: result.summary,
      output: result.output.slice(0, maxChars),
      ...(desktopStep
        ? {
            actionRequest: desktopStep.actionRequest,
            targetSummary: desktopStep.targetSummary,
            desktopAction: desktopStep,
          }
        : {}),
      ...(dispatchEnvelope ? { wbfmDispatch: dispatchEnvelope } : {}),
      ...(result.outcomeUnknown ? { outcomeUnknown: true } : {}),
    }),
    ...(result.ok ? {} : { error: result.summary }),
    durationMs,
    ...(result.citations ? { citations: result.citations } : {}),
  };
}

export function actionStepEventMeta(
  desktopStep: DesktopActionStepSummary | null,
): TaskStepActionMeta | undefined {
  return desktopStep
    ? { actionRequest: desktopStep.actionRequest, targetSummary: desktopStep.targetSummary }
    : undefined;
}

export function createTaskLoopActionStep(
  repo: Pick<TaskRunRepository, 'addStep'>,
  state: TaskLoopState,
  toolName: string,
  decision: TaskPlanDecision,
): TaskStepView {
  state.stepIndex += 1;
  return repo.addStep({
    runId: state.run.id,
    stepIndex: state.stepIndex,
    kind: 'action',
    toolName: toolName || null,
    reason: decision.reason,
    argsJson: JSON.stringify(decision.args ?? {}).slice(0, STEP_RESULT_MAX_CHARS),
  });
}
