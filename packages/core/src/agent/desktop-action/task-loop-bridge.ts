import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';
import type { PermissionLevel } from '@wbfm/shared/types';
import type { TaskRunView, TaskStepView } from '@wbfm/shared/schemas';
import type { TaskRunRepository, TaskStepDispatchEnvelope } from '@wbfm/database';
import { persistTaskStepDispatchMarker } from '../../tools/guard/dispatch-envelope';
import type { ToolGateParams, ToolGateResult } from '../../chat/tools/tool-permission-gate';
import type { ServiceDeps } from '../../services/base/deps';
import type { Tool, ToolContext, ToolResult } from '../../tools/types';
import { buildDesktopTrustedContext } from '../../tools/guard/desktop-trusted-context';
import { executeEntryToolCall, summarizeArgs } from '../../tools/tool-executor';
import { isDesktopWriteTool } from '../../governance/policy';
import { runDesktopActionLifecycle } from './task-action-flow';
import { desktopGateMetaFromGate } from './gate-meta';
import { buildDesktopActionStepSummary, type DesktopActionStepSummary } from './step-summary';
import { STEP_RESULT_MAX_CHARS, type TaskLoopState } from '../task-loop-helpers';
import type { TaskPlanDecision } from '../types';
import type {
  DesktopActionBeforeDispatch,
  DesktopActionGateMeta,
  DesktopActionLifecycleReport,
  DesktopActionRuntime,
  TaskLoopDesktopTarget,
  TaskStepActionMeta,
} from './types';

export type { TaskLoopDesktopTarget } from './types';

/** v7.10 Task 4：TaskLoop 与桌面动作执行链之间的桥接（保持主循环文件在行数门禁内）。 */

/** TaskLoop 服务端可信门控参数（目标/代际/runId，模型不可提供） */
export function buildTaskLoopGateRequest(input: {
  deps: ServiceDeps;
  tool: Tool;
  toolName: string;
  callId: string;
  decisionArgs: Record<string, unknown> | undefined;
  run: TaskRunView;
  signal?: AbortSignal;
  source: string;
  permission: PermissionLevel;
  runGeneration: number;
  stopEpoch: number;
  desktopTarget?: TaskLoopDesktopTarget;
}): ToolGateParams {
  const target = input.desktopTarget;
  return {
    deps: input.deps,
    tool: input.tool,
    toolName: input.toolName,
    callId: input.callId,
    argsSummary: summarizeArgs(input.toolName, input.decisionArgs ?? {}),
    args: input.decisionArgs ?? {},
    mode: input.run.permissionMode,
    workspacePath: input.run.workspacePath,
    assistantId: input.run.assistantId,
    taskScope: input.run.id,
    signal: input.signal,
    source: input.source,
    permission: input.permission,
    approvalContext: {
      runId: input.run.id,
      conversationId: input.run.conversationId,
      deepLink: `/tasks?run=${input.run.id}`,
    },
    runId: input.run.id,
    runGeneration: input.runGeneration,
    stopEpoch: input.stopEpoch,
    ...(target
      ? {
          target: {
            targetId: target.targetId,
            generation: target.generation,
            ...(target.source ? { source: target.source } : {}),
          },
        }
      : {}),
    ...(target?.origin ? { origin: target.origin } : {}),
  };
}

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

export async function runTaskLoopDesktopTool(
  input: RunTaskLoopDesktopToolInput,
): Promise<DesktopActionLifecycleReport> {
  const toolName = input.gate.actionRequest.action.toolName;
  const policy = input.deps.agentPolicy?.() ?? DEFAULT_AGENT_POLICY;
  const trusted = buildDesktopTrustedContext(toolName, input.gate.actionRequest.runId, policy);
  const trustedContext = trusted.ok ? trusted.value ?? null : null;
  return runDesktopActionLifecycle({
    deps: input.deps,
    entry: 'task_loop',
    tool: input.tool,
    rawArgs: input.rawArgs,
    toolCtx: input.toolCtx,
    gate: input.gate,
    scope: {
      runId: input.runId,
      runGeneration: input.runGeneration,
      stopEpoch: input.stopEpoch,
      source: 'task_loop',
      ...(input.desktopTarget?.providerIdentity
        ? { providerIdentity: input.desktopTarget.providerIdentity }
        : {}),
      ...(trustedContext ? { trustedContext } : {}),
      isStopped: input.isStopped,
      ...(input.beforeDispatch ? { beforeDispatch: input.beforeDispatch } : {}),
    },
    runtime: input.runtime,
    ...(input.signal ? { signal: input.signal } : {}),
    remainingSteps: input.remainingSteps,
    recoveryUsed: input.recoveryUsed,
  });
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

/** 动作执行统一入口：桌面写走受控生命周期，其余工具仍经唯一 executeEntryToolCall */
export async function executeTaskLoopAction(
  input: ExecuteTaskLoopActionInput,
): Promise<ExecuteTaskLoopActionResult> {
  const gateMeta = desktopGateMetaFromGate(input.gate);
  if (isDesktopWriteTool(input.toolName) && gateMeta) {
    let dispatchEnvelope: TaskStepDispatchEnvelope | null = null;
    const marker = input.dispatchMarker;
    const beforeDispatch: DesktopActionBeforeDispatch | undefined = marker
      ? (commit) => {
          const persisted = persistTaskStepDispatchMarker(
            marker.repo,
            marker.stepId,
            {
              attemptId: commit.context.attemptId,
              route: commit.normalized.route,
              ticketId: commit.ticket.ticketId,
              bodyHash: commit.ticket.bodyHash,
              runGeneration: commit.context.runGeneration,
              stopEpoch: commit.context.stopEpoch,
            },
          );
          if (!persisted.ok) return { ok: false, reasonCode: persisted.errorCode };
          dispatchEnvelope = persisted.envelope;
          return { ok: true };
        }
      : undefined;
    const report = await runTaskLoopDesktopTool({
      deps: input.deps,
      tool: input.tool,
      rawArgs: input.rawArgs,
      toolCtx: input.toolCtx,
      gate: gateMeta,
      runId: input.runId,
      runGeneration: input.runGeneration,
      stopEpoch: input.stopEpoch,
      runtime: input.runtime,
      ...(input.desktopTarget ? { desktopTarget: input.desktopTarget } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      isStopped: input.isStopped,
      remainingSteps: input.remainingSteps,
      recoveryUsed: input.recoveryUsed,
      ...(beforeDispatch ? { beforeDispatch } : {}),
    });
    return {
      result: report.result,
      desktopStep: buildDesktopActionStepSummary(report),
      recoveryConsumed: report.recoveryConsumed,
      dispatchEnvelope,
    };
  }
  if (input.signal?.aborted || input.isStopped()) {
    return {
      result: { ok: false, output: '任务已停止，未执行工具调用。', summary: '已停止（未执行）' },
      desktopStep: null,
      recoveryConsumed: input.recoveryUsed,
      dispatchEnvelope: null,
    };
  }
  const result = await executeEntryToolCall('task_loop', input.tool, input.rawArgs, input.toolCtx);
  return { result, desktopStep: null, recoveryConsumed: input.recoveryUsed, dispatchEnvelope: null };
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
