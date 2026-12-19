import { describe, expect, it, vi } from 'vitest';
import type { ServiceDeps } from '../../../services/base/deps';
import { runDesktopActionLifecycle } from '../task-action-flow';
import { DesktopActionOutcomeUnknownError } from '../types';
import type { DesktopActionVerifier, DesktopActionVerification } from '../types';
import { makeDesktopRuntime, makeGateMeta, makeTool, makeToolCtx, NOW } from './fixtures';

interface AuditRecord {
  kind: string;
  reasonCode?: string;
  outcome?: string;
}

function makeDeps(runtime: ReturnType<typeof makeDesktopRuntime>['runtime']) {
  const audits: AuditRecord[] = [];
  const deps = {
    audit: {
      safeAppend: (event: AuditRecord) => {
        audits.push(event);
        return true;
      },
    },
    desktopActions: runtime,
  } as unknown as ServiceDeps;
  return { deps, audits };
}

function baseInput(
  runtime: ReturnType<typeof makeDesktopRuntime>['runtime'],
  deps: ServiceDeps,
  overrides: Record<string, unknown> = {},
) {
  return {
    deps,
    entry: 'task_loop' as const,
    tool: makeTool('mouse_click'),
    rawArgs: { x: 5, y: 6 },
    toolCtx: makeToolCtx(),
    gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
    scope: {
      runId: 'run-1',
      runGeneration: 1,
      stopEpoch: 1,
      source: 'task_loop',
    },
    runtime,
    remainingSteps: 5,
    recoveryUsed: false,
    now: () => NOW,
    ...overrides,
  };
}

describe('v7.10 Task 4：桌面动作生命周期（提示窗口/执行/验证/恢复/审计）', () => {
  it('提示先于执行且目标与 ActionRequest 一致；验证匹配→成功落 step 摘要字段', async () => {
    const order: string[] = [];
    const indicator = {
      show: vi.fn(async (input: { targetSummary: string; toolName: string; actionRequest: unknown }) => {
        order.push('indicator');
        expect(input.toolName).toBe('mouse_click');
      }),
      cancel: vi.fn(),
    };
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'matched',
      reasonCode: 'EXPECTATION_MATCHED',
      observationGeneration: 11,
    }));
    const fixture = makeDesktopRuntime({
      indicator,
      verifier,
      indicatorWindowMs: 0,
      dispatchImpl: async () => {
        order.push('dispatch');
        return { ok: true, output: 'opened', summary: '已执行' };
      },
    });
    const { deps, audits } = makeDeps(fixture.runtime);
    const gate = makeGateMeta('mouse_click', { x: 5, y: 6 });
    const report = await runDesktopActionLifecycle(baseInput(fixture.runtime, deps, { gate }));

    expect(order).toEqual(['indicator', 'dispatch']);
    expect(indicator.show.mock.calls[0]![0]).toMatchObject({
      toolName: 'mouse_click',
      targetSummary: gate.targetSummary,
    });
    expect(report.record).toMatchObject({
      outcome: 'succeeded',
      dispatched: true,
      observationGeneration: gate.actionRequest.target.generation,
      runGeneration: 1,
      stopEpoch: 1,
    });
    expect(report.verification).toMatchObject({ status: 'matched', observationGeneration: 11 });
    expect(report.result).toMatchObject({ ok: true, output: 'opened' });
    expect(report.indicator).toMatchObject({ shown: true, cancelled: false });
    expect(audits.filter((a) => a.kind === 'action_outcome_unknown')).toHaveLength(0);
  });

  it('验证失败：写操作只执行一次；剩余步数允许时仅做一次有界只读复验，仍失败则如实落 failed', async () => {
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'mismatch',
      reasonCode: 'WINDOW_TITLE_MISMATCH',
    }));
    const fixture = makeDesktopRuntime({ verifier });
    const { deps, audits } = makeDeps(fixture.runtime);
    const report = await runDesktopActionLifecycle(
      baseInput(fixture.runtime, deps, { remainingSteps: 4 }),
    );
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(verifier).toHaveBeenCalledTimes(2);
    expect(report.record.outcome).toBe('failed');
    expect(report.verification).toMatchObject({
      status: 'mismatch',
      reasonCode: 'WINDOW_TITLE_MISMATCH',
      recoveryAttempted: true,
    });
    expect(report.recoveryConsumed).toBe(true);
    expect(report.result.ok).toBe(false);
    expect(report.result.summary).toContain('验证未通过');
    expect(audits.filter((a) => a.kind === 'action_outcome_unknown')).toHaveLength(0);
  });

  it('有界复验匹配→恢复成功；无剩余步数或恢复已用→不再复验，写操作不重放', async () => {
    const recoverVerifier = vi
      .fn()
      .mockResolvedValueOnce({ status: 'mismatch', reasonCode: 'WEB_TEXT_MISMATCH' } as const)
      .mockResolvedValueOnce({ status: 'matched', reasonCode: 'EXPECTATION_MATCHED' } as const) as unknown as DesktopActionVerifier;
    const recovered = makeDesktopRuntime({ verifier: recoverVerifier });
    const { deps: depsRecovered } = makeDeps(recovered.runtime);
    const recoveredReport = await runDesktopActionLifecycle(
      baseInput(recovered.runtime, depsRecovered, { remainingSteps: 3 }),
    );
    expect(recovered.dispatch).toHaveBeenCalledTimes(1);
    expect(recoverVerifier).toHaveBeenCalledTimes(2);
    expect(recoveredReport.result.ok).toBe(true);
    expect(recoveredReport.verification).toMatchObject({
      status: 'matched',
      recoveryAttempted: true,
      recoveredBy: 'BOUNDED_READONLY_REVERIFY',
    });

    const exhaustedVerifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'mismatch',
      reasonCode: 'WEB_TEXT_MISMATCH',
    }));
    const exhausted = makeDesktopRuntime({ verifier: exhaustedVerifier });
    const { deps: depsExhausted } = makeDeps(exhausted.runtime);
    const noSteps = await runDesktopActionLifecycle(
      baseInput(exhausted.runtime, depsExhausted, { remainingSteps: 1 }),
    );
    expect(exhausted.dispatch).toHaveBeenCalledTimes(1);
    expect(exhaustedVerifier).toHaveBeenCalledTimes(1);
    expect(noSteps.verification).toMatchObject({ status: 'mismatch' });
    expect(noSteps.recoveryConsumed).toBe(false);

    const usedVerifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'mismatch',
      reasonCode: 'WEB_TEXT_MISMATCH',
    }));
    const used = makeDesktopRuntime({ verifier: usedVerifier });
    const { deps: depsUsed } = makeDeps(used.runtime);
    const alreadyUsed = await runDesktopActionLifecycle(
      baseInput(used.runtime, depsUsed, { remainingSteps: 5, recoveryUsed: true }),
    );
    expect(used.dispatch).toHaveBeenCalledTimes(1);
    expect(usedVerifier).toHaveBeenCalledTimes(1);
    expect(alreadyUsed.recoveryConsumed).toBe(true);
  });

  it('验证超时→outcome_unknown 落库并写 action_outcome_unknown 审计；不自动重试写操作', async () => {
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'timeout',
      reasonCode: 'VERIFY_TIMEOUT',
    }));
    const fixture = makeDesktopRuntime({ verifier });
    const { deps, audits } = makeDeps(fixture.runtime);
    const report = await runDesktopActionLifecycle(baseInput(fixture.runtime, deps));
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(verifier).toHaveBeenCalledTimes(1);
    expect(report.record.outcome).toBe('outcome_unknown');
    expect(report.verification).toMatchObject({ status: 'timeout', reasonCode: 'VERIFY_TIMEOUT' });
    expect(report.result.ok).toBe(false);
    expect(report.result.summary).toContain('结果未知');
    const unknownAudits = audits.filter((a) => a.kind === 'action_outcome_unknown');
    expect(unknownAudits).toHaveLength(1);
    expect(unknownAudits[0]).toMatchObject({ reasonCode: 'POST_VERIFY_TIMEOUT' });
  });

  it('指示窗口内收到停止：不执行、不验证，写 action_ticket_cancelled 审计', async () => {
    const controller = new AbortController();
    const indicator = {
      show: vi.fn(async () => {
        controller.abort();
      }),
      cancel: vi.fn(async () => undefined),
    };
    const verifier: DesktopActionVerifier = vi.fn();
    const fixture = makeDesktopRuntime({ indicator, verifier, indicatorWindowMs: 5_000 });
    const { deps, audits } = makeDeps(fixture.runtime);
    const report = await runDesktopActionLifecycle(
      baseInput(fixture.runtime, deps, { signal: controller.signal }),
    );
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(verifier).not.toHaveBeenCalled();
    expect(indicator.cancel).toHaveBeenCalledTimes(1);
    expect(report.record.outcome).toBe('cancelled');
    expect(report.result.ok).toBe(false);
    expect(report.result.summary).toContain('已取消');
    expect(audits.some((a) => a.kind === 'action_ticket_cancelled')).toBe(true);
  });

  it('dispatch 抛错：保守记 outcome_unknown 并写审计；参数漂移拒绝写 policy_denied 审计', async () => {
    const unknownFixture = makeDesktopRuntime({
      dispatchImpl: async () => {
        throw new DesktopActionOutcomeUnknownError('连接中断');
      },
    });
    const { deps: unknownDeps, audits: unknownAudits } = makeDeps(unknownFixture.runtime);
    const unknownReport = await runDesktopActionLifecycle(
      baseInput(unknownFixture.runtime, unknownDeps),
    );
    expect(unknownFixture.dispatch).toHaveBeenCalledTimes(1);
    expect(unknownReport.record.outcome).toBe('outcome_unknown');
    expect(unknownReport.result.summary).toContain('结果未知');
    expect(
      unknownAudits.some(
        (a) => a.kind === 'action_outcome_unknown' && a.reasonCode === 'DISPATCH_RESULT_UNKNOWN',
      ),
    ).toBe(true);

    const driftFixture = makeDesktopRuntime();
    const { deps: driftDeps, audits: driftAudits } = makeDeps(driftFixture.runtime);
    const driftReport = await runDesktopActionLifecycle(
      baseInput(driftFixture.runtime, driftDeps, { rawArgs: { x: 8, y: 9 } }),
    );
    expect(driftFixture.dispatch).not.toHaveBeenCalled();
    expect(driftReport.record.outcome).toBe('denied');
    expect(driftReport.result.summary).toContain('已拒绝');
    expect(driftAudits.some((a) => a.kind === 'policy_denied')).toBe(true);
  });
});
