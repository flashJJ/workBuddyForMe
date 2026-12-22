import { createSubagentRunRepository } from '@wbfm/database';
import type { SubagentRunStatus, SubagentRunView } from '@wbfm/shared/schemas';
import type { SubagentProviderResult } from '../subagent-provider';
import { finishSubagentRunScope, type SubagentPendingRun } from '../subagent-run-scope';
import { subagentWorkSignal } from '../subagent-signal';
import type { SubagentRunServiceDeps } from './subagent-run-service-deps';

/** 外部代理运行终态收敛与回投（从 subagent-run-service 拆出守行数门禁） */

type SubagentRunRepo = ReturnType<typeof createSubagentRunRepository>;

export interface SubagentRunFinalizerParams {
  repo: SubagentRunRepo;
  pending: Map<string, SubagentPendingRun>;
  waiters: Map<string, Array<(run: SubagentRunView) => void>>;
  sessionLog: SubagentRunServiceDeps['sessionLog'];
  workSignals: SubagentRunServiceDeps['workSignals'];
  completions: SubagentRunServiceDeps['completions'];
}

export function createSubagentRunFinalizer(params: SubagentRunFinalizerParams) {
  const { repo, pending, waiters, sessionLog, workSignals, completions } = params;

  function notifySettled(run: SubagentRunView): void {
    for (const resolve of waiters.get(run.id) ?? []) resolve(run);
    waiters.delete(run.id);
  }

  function finalize(run: SubagentRunView, result: SubagentProviderResult): void {
    const status: SubagentRunStatus =
      result.errorCode === 'budget_exceeded' ? 'budget_exceeded' : result.status;
    const updated = repo.finish(run.id, {
      status,
      summary: result.summary || null,
      errorCode: result.status === 'done' ? null : (result.errorCode ?? null),
      errorMessage: result.status === 'done' ? null : (result.error ?? null),
      outputBytes: result.outputBytes ?? 0,
    });
    const pendingEntry = pending.get(run.id);
    pending.delete(run.id);
    finishSubagentRunScope(pendingEntry);
    if (updated) {
      sessionLog.record({
        scope: 'agent',
        scopeId: run.id,
        type: 'subagent_finished',
        payload: {
          status,
          errorCode: updated.errorCode,
          outputBytes: updated.outputBytes,
          summary: updated.summary?.slice(0, 500) ?? null,
        },
      });
      const outcome = status === 'done' ? 'succeeded' : status === 'cancelled' ? 'cancelled' : 'failed';
      workSignals.ingestSubagent(
        subagentWorkSignal(updated, outcome, null, updated.errorMessage, updated.endedAt),
      );
      completions.completeSubagent(updated);
      notifySettled(updated);
    }
  }

  function finishCancelled(run: SubagentRunView, error: string, errorCode: string): void {
    finalize(run, { status: 'cancelled', summary: '', error, errorCode, outputBytes: 0 });
  }

  return { notifySettled, finalize, finishCancelled };
}
