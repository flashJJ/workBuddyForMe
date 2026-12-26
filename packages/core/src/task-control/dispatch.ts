import { createTaskRunRepository } from '@wbfm/database';
import type { ServiceDeps, TaskRunnerPort } from '../services/base/service-deps';
import {
  buildNoOwnedTaskReply,
  type OwnershipLanguage,
} from '../task-ownership';
import { collectActiveRunProgress, renderProgressReply } from '../task-progress';
import type { ParsedTaskControlIntent, TaskControlAction } from './intent';
import {
  replyAlreadyRunning,
  replyClarify,
  replyMultipleRunning,
  replyNeedsConfirm,
  replyPaused,
  replyResumed,
  replySteered,
  replyStopped,
  replyTaskGone,
} from './replies';
import {
  TASK_CONTROL_CONFIRM_TTL_MS,
  type PendingCancel,
  type RouteContext,
  type TaskControlOutcome,
} from './types';

/** v7.37 任务控制分派：五动作执行 + 取消二次确认（不写审计/缓存，由 router 统一处理） */

export interface TaskControlDispatcher {
  dispatch(route: RouteContext, intent: ParsedTaskControlIntent): TaskControlOutcome;
  confirmCancel(route: RouteContext, pending: PendingCancel): TaskControlOutcome;
}

export function createTaskControlDispatcher(input: {
  deps: ServiceDeps;
  taskRunner: TaskRunnerPort;
  pendingCancels: Map<string, PendingCancel>;
}): TaskControlDispatcher {
  const { deps, taskRunner, pendingCancels } = input;

  const executed = (action: TaskControlAction, reply: string, runId: string): TaskControlOutcome => ({
    handled: true,
    action,
    result: 'executed',
    reply,
    targetRunId: runId,
  });

  const failed = (action: TaskControlAction, reply: string, runId: string): TaskControlOutcome => ({
    handled: true,
    action,
    result: 'failed',
    reply,
    targetRunId: runId,
  });

  const clarify = (action: TaskControlAction, titles: string[], lang: OwnershipLanguage): TaskControlOutcome => ({
    handled: true,
    action,
    result: 'clarify',
    reply: replyClarify(titles, lang),
    targetRunId: null,
  });

  const noActive = (
    action: TaskControlAction,
    otherAssistantActiveCount: number,
    lang: OwnershipLanguage,
  ): TaskControlOutcome => ({
    handled: true,
    action,
    result: 'no_active',
    reply: buildNoOwnedTaskReply({ otherAssistantActiveCount, lang }),
    targetRunId: null,
  });

  const runStatus = (route: RouteContext, action: TaskControlAction): TaskControlOutcome => {
    const { owned, otherAssistantActiveCount, lang, now } = route;
    const repo = createTaskRunRepository(deps.db);
    const pendingApprovalRunIds = new Set(
      (deps.approvals?.list() ?? [])
        .map((approval) => approval.runId)
        .filter((id): id is string => Boolean(id)),
    );
    const summary = collectActiveRunProgress({
      runs: owned,
      stepsOf: (runId) => repo.listSteps(runId),
      pendingApprovalRunIds,
      now,
    });
    if (summary.entries.length === 0) return noActive(action, otherAssistantActiveCount, lang);
    return {
      handled: true,
      action,
      result: 'executed',
      reply: renderProgressReply(summary, lang),
      targetRunId: null,
    };
  };

  const runPause = (route: RouteContext): TaskControlOutcome => {
    const run = route.owned[0]!;
    const ok = taskRunner.pause(run.id);
    return ok
      ? executed('pause', replyPaused(run.goal, route.lang), run.id)
      : failed('pause', replyTaskGone(run.goal, route.lang), run.id);
  };

  const runResume = (route: RouteContext): TaskControlOutcome => {
    const { owned, lang } = route;
    const paused = owned.filter((run) => run.status === 'paused');
    if (paused.length > 1) return clarify('resume', paused.map((run) => run.goal), lang);
    const target = paused[0] ?? (owned.length === 1 ? owned[0]! : null);
    if (!target) {
      return {
        handled: true,
        action: 'resume',
        result: 'executed',
        reply: replyMultipleRunning(owned.length, lang),
        targetRunId: null,
      };
    }
    if (target.status !== 'paused') return executed('resume', replyAlreadyRunning(target.goal, lang), target.id);
    const ok = taskRunner.resume(target.id);
    return ok
      ? executed('resume', replyResumed(target.goal, lang), target.id)
      : failed('resume', replyTaskGone(target.goal, lang), target.id);
  };

  const runCancel = (route: RouteContext, intent: ParsedTaskControlIntent): TaskControlOutcome => {
    const run = route.owned[0]!;
    if (intent.explicitness === 'contextual') {
      pendingCancels.set(route.request.conversationId, {
        runId: run.id,
        title: run.goal,
        expiresAt: route.now + TASK_CONTROL_CONFIRM_TTL_MS,
      });
      return {
        handled: true,
        action: 'cancel',
        result: 'needs_confirm',
        reply: replyNeedsConfirm(run.goal, route.lang),
        targetRunId: run.id,
      };
    }
    const ok = taskRunner.stop(run.id, { source: 'user' });
    return ok
      ? executed('cancel', replyStopped(run.goal, route.lang), run.id)
      : failed('cancel', replyTaskGone(run.goal, route.lang), run.id);
  };

  const runRevise = (route: RouteContext, intent: ParsedTaskControlIntent): TaskControlOutcome => {
    const run = route.owned[0]!;
    const requirement = intent.requirement ?? '';
    const ok = Boolean(requirement) && taskRunner.steer(run.id, requirement);
    return ok
      ? executed('revise', replySteered(run.goal, route.lang), run.id)
      : failed('revise', replyTaskGone(run.goal, route.lang), run.id);
  };

  return {
    confirmCancel(route, pending) {
      const target = route.owned.find((run) => run.id === pending.runId);
      if (!target) {
        return {
          handled: true,
          action: 'cancel',
          result: 'no_active',
          reply: replyTaskGone(pending.title, route.lang),
          targetRunId: pending.runId,
        };
      }
      const ok = taskRunner.stop(target.id, { source: 'user' });
      return ok
        ? executed('cancel', replyStopped(target.goal, route.lang), target.id)
        : failed('cancel', replyTaskGone(target.goal, route.lang), target.id);
    },

    dispatch(route, intent) {
      if (intent.action === 'status') return runStatus(route, 'status');
      if (route.owned.length === 0) {
        return noActive(intent.action, route.otherAssistantActiveCount, route.lang);
      }
      if (route.owned.length > 1 && intent.action !== 'resume') {
        return clarify(intent.action, route.owned.map((run) => run.goal), route.lang);
      }
      switch (intent.action) {
        case 'pause':
          return runPause(route);
        case 'resume':
          return runResume(route);
        case 'cancel':
          return runCancel(route, intent);
        case 'revise':
          return runRevise(route, intent);
        default:
          return { handled: false };
      }
    },
  };
}
