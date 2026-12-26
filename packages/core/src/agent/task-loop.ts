import { randomUUID } from 'node:crypto';
import { MANDATORY_RETRIEVAL_GRACE } from '@wbfm/shared/constants';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { createTaskRunRepository } from '@wbfm/database';
import type { ToolContext } from '../tools/types';
import { gateToolPermission } from '../chat/tools/tool-permission-gate';
import {
  DesktopObservationBinder,
  actionStepEventMeta,
  buildTaskLoopGateRequest,
  buildTaskLoopStepFinish,
  createTaskLoopActionStep,
  executeTaskLoopAction, getDesktopActionRuntime,
  resolveTaskLoopDesktopTarget,
} from './desktop-action/index';
import type { TaskPlanDecision } from './types';
import { TaskLoopWriteFence, createObserveStep, createTaskLoopRuntime, createTaskLoopToolContext, recordTaskLoopActionResult, stopForPolicyLimit } from './task-loop-runtime';
import { createTaskLoopControl, type TaskLoopEvent, type TaskLoopParams } from './control';
import { STEP_RESULT_MAX_CHARS, createTaskLoopInternals, createTaskLoopState, produceObserveStep, mandatoryRetrievalCorrection } from './task-loop-helpers';
import { resolveTaskKind } from './loop/task-evidence';
import {
  buildObserveFinishPayload,
  buildTaskDecisionInput,
  failActionStep,
  finishByDecision,
  finishStoppedByUser,
} from './loop/task-loop-steps';
import { sys } from '../i18n/system-text';
/**
 * 任务 Agent 循环：观察 → 决策 → 门控 → 执行 → 再观察。
 * 护栏：步数上限（maxSteps）+ 连续失败上限（TASK_MAX_FAILURES）+ 熔断联动
 * （目标工具已熔断直接终止）+ AbortSignal/控制句柄急停；全程落库 task_steps。
 * 生成器返回终态运行视图。
 */
export async function* runTaskLoop(
  params: TaskLoopParams,
): AsyncGenerator<TaskLoopEvent, TaskRunView> {
  const { deps, runtime, planner, allowedTools, signal } = params;
  const control = params.control ?? createTaskLoopControl();
  const observeMode = params.observeMode ?? 'screen';
  const repo = createTaskRunRepository(deps.db);
  const observeToolName = params.observeToolName ?? 'screen_snapshot';
  const toolCtx: ToolContext = createTaskLoopToolContext(deps, params);

  const taskKind = resolveTaskKind({
    explicit: params.taskKind,
    observeMode,
    allowedTools,
    isReadOnlyTool: (name) => runtime.resolveTool(name)?.tool.permission === 'read',
  });
  const state = createTaskLoopState(repo.updateRunStatus(params.run.id, 'running') ?? params.run, taskKind, params.evidenceBoundaryStepIndex);
  const desktopRuntime = params.desktopActions ?? getDesktopActionRuntime();
  const observationBinder = new DesktopObservationBinder(); const writeFence = new TaskLoopWriteFence();
  const runGeneration = params.runGeneration ?? 1; const stopEpoch = params.stopEpoch ?? 1;
  let pendingCorrection: string | undefined;
  const { toolCatalog, subtaskContext, runtimeLimits } = createTaskLoopRuntime({
    deps,
    runtime,
    allowedTools,
    run: state.run,
    ...(params.subtaskBrief
      ? { subtaskBrief: params.subtaskBrief, subtaskAcceptance: params.subtaskAcceptance }
      : {}),
  });
  const { taskEvent, stepStarted, stepFinished, finalize, checkLimits, failStep, afterFail } =
    createTaskLoopInternals({ repo, deps, state, runGeneration });

  yield taskEvent('run_started');

  for (;;) {
    if (signal?.aborted || control.state === 'stopped') {
      return yield* finishStoppedByUser(finalize);
    }
    if (control.state === 'paused') {
      state.run = repo.updateRunStatus(state.run.id, 'paused') ?? state.run;
      yield taskEvent('run_paused');
      await control.waitIfPaused();
      if ((control.state as string) === 'stopped' || signal?.aborted) {
        return yield* finishStoppedByUser(finalize);
      }
      state.run = repo.updateRunStatus(state.run.id, 'running') ?? state.run;
      yield taskEvent('run_resumed');
    }
    /* ---- v7.37：运行中改口（steer）——下一步观察注入并推进证据边界（仅统计改口后的成功动作）；v2.13 运行时长限额 ---- */
    const steering = control.drainSteer(); if (steering.length > 0) { state.pendingSteer = steering; state.evidenceBoundaryStepIndex = state.stepIndex; }

    if (runtimeLimits.expired()) return yield* stopForPolicyLimit({ repo, finalize });

    /* ---- 观察（screen=截图；tool=合成工具观察，不截图；correction=强制纠正文本） ---- */
    state.stepIndex += 1;
    const observeStep = createObserveStep(repo, state, observeMode, pendingCorrection);
    yield stepStarted(observeStep);
    const observed = await produceObserveStep({
      mode: observeMode,
      goal: state.run.goal,
      steps: repo.listSteps(state.run.id),
      pendingCorrection,
      ...(state.pendingSteer ? { pendingSteer: state.pendingSteer, consumeSteer: () => { state.pendingSteer = undefined; } } : {}),
      consumeCorrection: () => {
        pendingCorrection = undefined;
      },
      runtime,
      deps,
      observeToolName,
      toolCtx,
      runId: state.run.id,
      stepIndex: state.stepIndex,
    });
    const observation = observed.observation;
    repo.finishStep(observeStep.id, buildObserveFinishPayload(observed));
    const obsFinished = stepFinished(observeStep.id);
    if (obsFinished) yield obsFinished;
    if (!observation && observeMode === 'screen') {
      const hit = afterFail();
      if (hit) {
        yield hit.event;
        return hit.run;
      }
      continue;
    }
    if (signal?.aborted) {
      return yield* finishStoppedByUser(finalize);
    }

    /* ---- 决策 ---- */
    let decision: TaskPlanDecision;
    try {
      const decisionInput = buildTaskDecisionInput({
        goal: state.run.goal, steps: repo.listSteps(state.run.id), observation, allowedTools,
        observeMode, subtaskContext, knowledgeBaseNames: params.knowledgeBaseNames, toolCatalog,
        maxSteps: state.run.maxSteps, contextBlock: params.contextBlock,
      });
      decision = await planner.decide(decisionInput, signal);
    } catch (error) {
      if (signal?.aborted) {
        return yield* finishStoppedByUser(finalize);
      }
      const message = error instanceof Error ? error.message : String(error);
      const s = failStep(
        sys('agentTrace.step.modelDecision'),
        sys('agentTrace.step.decideFailed', { message }),
      );
      const f = stepFinished(s.id);
      if (f) yield f;
      const hit = afterFail();
      if (hit) {
        yield hit.event;
        return hit.run;
      }
      continue;
    }
    if (signal?.aborted) {
      return yield* finishStoppedByUser(finalize);
    }

    /* ---- 零检索收尾门控：授权知识库且未成功检索前，done/fail 驳回为强制纠正 ---- */
    const correction = mandatoryRetrievalCorrection({
      allowedTools,
      steps: repo.listSteps(state.run.id),
      decision,
      graceLeft: state.correctionViolations < MANDATORY_RETRIEVAL_GRACE,
    });
    if (correction) {
      state.correctionViolations += 1;
      pendingCorrection = correction;
      continue;
    }

    /* ---- 完成 / 宣告失败 ---- */
    if (decision.action !== 'tool') {
      return yield* finishByDecision({ repo, state, decision, stepStarted, stepFinished, finalize });
    }

    /* ---- 工具动作 ---- */
    const toolName = decision.tool ?? '';
    const resolved = runtime.resolveTool(toolName);
    const actionStep = createTaskLoopActionStep(repo, state, toolName, decision);
    yield stepStarted(actionStep);

    if (!resolved || !allowedTools.includes(toolName)) {
      const hit = yield* failActionStep({
        repo, stepId: actionStep.id, stepFinished, afterFail,
        error: sys('agentTrace.step.toolNotAllowed', { tool: toolName }),
      });
      if (hit) { yield hit.event; return hit.run; }
      continue;
    }
    const runtimeLimit = runtimeLimits.checkTool(resolved.tool, resolved.source);
    if (!runtimeLimit.allowed) {
      return yield* stopForPolicyLimit({ repo, finalize, actionStepId: actionStep.id, error: `策略限额：${runtimeLimit.reason}` });
    }
    if (deps.breakers?.isTripped(toolName)) {
      repo.finishStep(actionStep.id, {
        status: 'failed',
        error: sys('agentTrace.step.breakerTripped', { tool: toolName }),
      });
      const tripped = stepFinished(actionStep.id);
      if (tripped) yield tripped;
      const fin = finalize('failed', 'breaker');
      yield fin.event;
      return fin.run;
    }
    if (writeFence.blocked(toolName, decision.args ?? {})) {
      const hit = yield* failActionStep({
        repo, stepId: actionStep.id, stepFinished, afterFail,
        error: '结果未知的写调用禁止自动重放（请先只读确认结果）',
      });
      if (hit) { yield hit.event; return hit.run; }
      continue;
    }
    const desktopTarget = resolveTaskLoopDesktopTarget(observationBinder, params.desktopTarget, { toolName, args: decision.args ?? {}, runId: state.run.id });
    const gate = yield* gateToolPermission(
      buildTaskLoopGateRequest({
        deps, tool: resolved.tool, toolName, callId: `task-${randomUUID()}`,
        decisionArgs: decision.args ?? {}, run: state.run, signal, source: resolved.source,
        permission: resolved.tool.permission ?? 'read', runGeneration, stopEpoch,
        ...(desktopTarget ? { desktopTarget } : {}),
      }),
    );
    if (gate.denied) {
      if (signal?.aborted) {
        return yield* finishStoppedByUser(finalize);
      }
      const hit = yield* failActionStep({
        repo, stepId: actionStep.id, stepFinished, afterFail,
        error: sys('agentTrace.step.denied'),
      });
      if (hit) { yield hit.event; return hit.run; }
      continue;
    }

    const startedAt = Date.now();
    const executed = await executeTaskLoopAction({
      deps, toolName, tool: resolved.tool, rawArgs: decision.args ?? {}, toolCtx, gate,
      runId: state.run.id, runGeneration, stopEpoch, runtime: desktopRuntime, dispatchMarker: { repo, stepId: actionStep.id },
      ...(desktopTarget ? { desktopTarget } : {}),
      ...(signal ? { signal } : {}),
      isStopped: () => control.state === 'stopped' || signal?.aborted === true,
      remainingSteps: Math.max(0, state.run.maxSteps - state.run.stepCount),
      recoveryUsed: state.desktopRecoveryUsed === true,
    });
    const durationMs = Date.now() - startedAt;
    const result = executed.result;
    recordTaskLoopActionResult({ binder: observationBinder, fence: writeFence, deps, runId: state.run.id, toolName, args: decision.args ?? {}, result, desktopAudited: Boolean(executed.desktopStep) });
    state.desktopRecoveryUsed = executed.recoveryConsumed;
    deps.breakers?.recordResult(toolName, result.ok);
    repo.finishStep(actionStep.id, buildTaskLoopStepFinish(
      result, executed.desktopStep, durationMs, STEP_RESULT_MAX_CHARS, executed.dispatchEnvelope));
    const actFinished = stepFinished(actionStep.id, actionStepEventMeta(executed.desktopStep));
    if (actFinished) yield actFinished;
    state.consecutiveFailures = result.ok ? 0 : state.consecutiveFailures + 1;
    state.run = repo.incrementRunCounters(state.run.id, { failed: !result.ok }) ?? state.run;
    const hit = checkLimits();
    if (hit) {
      yield hit.event;
      return hit.run;
    }
  }
}
