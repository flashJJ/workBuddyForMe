import { createSubagentRunRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type {
  SubagentProviderInfo,
  SubagentRunInput,
  SubagentRunView,
} from '@wbfm/shared/schemas';
import { SUBAGENT_CLI_PROVIDER_ID } from '@wbfm/shared/schemas';
import { requestSubagentPermission } from './subagent-approval';
import { isTerminalSubagentRun, subagentWorkSignal } from './subagent-signal';
import type { SubagentProvider, SubagentProviderResult } from './subagent-provider';
import { createCliSubagentProvider } from '../cli/cli-subagent-provider';
import { validateSubagentCwd } from '../cli/cli-command';
import { authorizeSubagentRun } from './subagent-run-approval';
import { recordSubagentPermission, recordSubagentPermissionRequested } from './subagent-audit';
import { finalizeInternalFailure } from './subagent-internal-failure';
import {
  attachSubagentRunScope,
  cancelAllSubagentPending,
  cancelSubagentPending,
  type SubagentPendingRun,
} from './subagent-run-scope';
import type { SubagentRunServiceDeps } from './service/subagent-run-service-deps';
import { createSubagentProviderRefresher } from './service/subagent-provider-refresh';
import { createSubagentRunFinalizer } from './service/subagent-run-finalizer';

/**
 * v2.11 外部代理运行服务：
 * 审批（fail-closed）→ spawn → 证据（subagent_runs / WorkSignal / session_events）→ 幂等回投。
 * 未启用时注册表为空，对外零影响。
 */

const APPROVAL_TIMEOUT_MS = 5 * 60_000;

type PendingRun = SubagentPendingRun;

export type { SubagentRunServiceDeps } from './service/subagent-run-service-deps';

export function createSubagentRunService(deps: SubagentRunServiceDeps) {
  const repo = createSubagentRunRepository(deps.db);
  const pending = new Map<string, PendingRun>();
  const waiters = new Map<string, Array<(run: SubagentRunView) => void>>();
  const factory = deps.providerFactory ?? createCliSubagentProvider;
  const approvalTimeoutMs = deps.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS;
  const refresh = createSubagentProviderRefresher({
    settings: deps.settings,
    providers: deps.providers,
    pending,
    providerFactory: factory,
    cancelPending: (id, entry) => cancelSubagentPending(deps, id, entry),
  });
  const { notifySettled, finalize, finishCancelled } = createSubagentRunFinalizer({
    repo,
    pending,
    waiters,
    sessionLog: deps.sessionLog,
    workSignals: deps.workSignals,
    completions: deps.completions,
  });
  async function execute(
    run: SubagentRunView,
    provider: SubagentProvider,
    input: SubagentRunInput,
    cwd: string,
  ): Promise<void> {
    const entry: PendingRun = { controller: new AbortController(), cancelled: false };
    pending.set(run.id, entry);
    attachSubagentRunScope(deps, run.id, entry);
    deps.workSignals.ingestSubagent(subagentWorkSignal(run, 'waiting', '等待运行审批', null));
    const approval = await authorizeSubagentRun({
      run,
      cwd,
      approvals: deps.approvals,
      settings: deps.settings,
      audit: deps.audit,
      timeoutMs: approvalTimeoutMs,
      isCancelled: () => pending.get(run.id)?.cancelled === true,
    });
    if (!approval.ok) {
      finishCancelled(run, approval.error, approval.errorCode);
      return;
    }

    repo.markStarted(run.id);
    const started = repo.get(run.id) ?? run;
    deps.sessionLog.record({
      scope: 'agent',
      scopeId: run.id,
      type: 'subagent_started',
      payload: {
        providerId: provider.id,
        goal: run.goal.slice(0, 200),
        cwd,
        conversationId: run.conversationId,
      },
    });
    deps.workSignals.ingestSubagent(subagentWorkSignal(started, 'running', '请求外部代理', null));

    let result: SubagentProviderResult;
    try {
      result = await provider.run(
        {
          goal: input.goal,
          conversationId: input.conversationId,
          budget: input.budget,
          cwd,
          ...(input.sandboxDegradedConfirmed === true
            ? { sandboxDegradedConfirmed: true }
            : {}),
          requestPermission: (frame, signal) =>
            requestSubagentPermission(deps.approvals, started, frame, signal, approvalTimeoutMs, {
              onRequested: (frameId) => recordSubagentPermissionRequested(deps.audit, started, frameId),
              onSettled: (frameId, allowed) =>
                recordSubagentPermission(deps.audit, started, frameId, allowed),
            }),
        },
        entry.controller.signal,
      );
    } catch (error) {
      result = {
        status: 'failed',
        summary: '',
        error: error instanceof Error ? error.message : String(error),
        errorCode: 'provider_error',
        outputBytes: 0,
      };
    }
    finalize(run, result);
  }

  return {
    refresh,

    providers(): SubagentProviderInfo[] {
      refresh();
      return deps.providers.list();
    },

    list(limit = 20): SubagentRunView[] {
      return repo.list(limit);
    },

    /** 创建运行并异步等待审批；立即返回 queued 记录 */
    start(input: SubagentRunInput): SubagentRunView {
      refresh();
      const provider = deps.providers.get(SUBAGENT_CLI_PROVIDER_ID);
      if (!provider) throw ApiError.validation('外部代理未启用或命令不可用');
      if (!provider.available()) throw ApiError.validation('外部代理命令不可用');
      const cwd = validateSubagentCwd(input.cwd, { dataRoot: deps.dataRoot });
      const run = repo.create({
        providerId: provider.id,
        goal: input.goal,
        cwd,
        conversationId: input.conversationId ?? null,
      });
      void execute(run, provider, input, cwd).catch((error) =>
        finalizeInternalFailure(
          { repo, pending, notifySettled, workSignals: deps.workSignals, completions: deps.completions },
          run,
          error,
        ),
      );
      return run;
    },

    cancel(id: string): SubagentRunView {
      const run = repo.get(id);
      if (!run) throw ApiError.notFound('外部代理运行', id);
      if (isTerminalSubagentRun(run.status)) return run;
      const entry = pending.get(id);
      // v7.10 Task 5：取消推进统一 runControl 代际并使在途票据/redeem 失效
      if (entry) cancelSubagentPending(deps, id, entry);
      else {
        // v7.70 REL-04：无内存句柄但 DB 仍非终态（通常是上一进程遗留）——
        // 取消接口必须能收敛，而不是原样返回幽灵记录。
        repo.finish(id, {
          status: 'cancelled',
          errorCode: 'INTERRUPTED',
          errorMessage: '运行已中断（无活动句柄）',
        });
      }
      return repo.get(id) ?? run;
    },

    /** v7.10 Task 5：急停全部在途外部代理运行（与 runControl.stopAll 同代际）；v7.39 可按已登记 id 过滤 */
    cancelAll(onlyIds?: readonly string[]): number {
      return cancelAllSubagentPending(deps, pending, onlyIds);
    },

    /** 测试/内部等待终态（不含超时；调用方自行控制） */
    whenSettled(id: string): Promise<SubagentRunView> {
      const run = repo.get(id);
      if (!run) return Promise.reject(ApiError.notFound('外部代理运行', id));
      if (isTerminalSubagentRun(run.status)) return Promise.resolve(run);
      return new Promise((resolve) => {
        const list = waiters.get(id) ?? [];
        list.push(resolve);
        waiters.set(id, list);
      });
    },
  };
}

export type SubagentRunService = ReturnType<typeof createSubagentRunService>;
