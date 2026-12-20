import { describe, expect, it, vi } from 'vitest';
import { runDesktopActionLifecycle } from '../../task-action-flow';
import {
  DesktopActionOutcomeUnknownError,
  type DesktopActionVerification,
  type DesktopActionVerifier,
} from '../../types';
import { makeDesktopRuntime } from '../../__tests__/fixtures';
import { baseInput, makeDeps, setupPerformance, wirePerf } from './u5-2-flow-harness';

describe('v7.71 U5-2：生命周期结果归类与角色反馈（失败/超时/未知不重试写）', () => {
  it('只读复核失败/超时/缺失与 dispatch 抛错：分别 failed / outcome-unknown，绝不自动重试写', async () => {
    // mismatch：保持 execution completed + verification failed + resolution failed
    const mismatchPerf = setupPerformance();
    const mismatchVerifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'mismatch',
      reasonCode: 'WINDOW_TITLE_MISMATCH',
    }));
    const mismatchFixture = makeDesktopRuntime({ verifier: mismatchVerifier });
    const mismatchDeps = makeDeps();
    await runDesktopActionLifecycle(
      baseInput(wirePerf(mismatchFixture, mismatchPerf), mismatchDeps.deps, { remainingSteps: 1 }),
    );
    expect(mismatchFixture.dispatch).toHaveBeenCalledTimes(1);
    expect(mismatchVerifier).toHaveBeenCalledTimes(1);
    expect(mismatchPerf.intents[1]?.payload).toEqual({ outcome: 'failed', tone: 'failure' });
    expect(mismatchPerf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'failed', execution: 'completed', verification: 'failed', resolution: 'failed',
    });

    // timeout：outcome-unknown + 既有 action_outcome_unknown 审计带最小关联
    const timeoutPerf = setupPerformance();
    const timeoutVerifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'timeout',
      reasonCode: 'VERIFY_TIMEOUT',
    }));
    const timeoutFixture = makeDesktopRuntime({ verifier: timeoutVerifier });
    const timeoutDeps = makeDeps();
    await runDesktopActionLifecycle(
      baseInput(wirePerf(timeoutFixture, timeoutPerf), timeoutDeps.deps),
    );
    expect(timeoutFixture.dispatch).toHaveBeenCalledTimes(1);
    expect(timeoutPerf.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(timeoutPerf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'outcome-unknown', execution: 'completed', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    const unknownAudit = timeoutDeps.audits.find((item) => item.kind === 'action_outcome_unknown');
    expect(unknownAudit?.outcome).toContain('perfIntent:tp:');
    expect(JSON.stringify(timeoutDeps.audits)).not.toMatch(/ticket-test-|grantId|ticketId|WBFM_TOKEN/);

    // verification 缺失（无 verifier）：不得视为通过
    const noVerifierPerf = setupPerformance();
    const noVerifierFixture = makeDesktopRuntime({});
    await runDesktopActionLifecycle(
      baseInput(wirePerf(noVerifierFixture, noVerifierPerf), makeDeps().deps),
    );
    expect(noVerifierFixture.dispatch).toHaveBeenCalledTimes(1);
    expect(noVerifierPerf.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(noVerifierPerf.orchestrator.terminalSnapshots()[0]?.stage).toBe('outcome-unknown');

    // dispatch 抛错：保守 outcome-unknown，不自动重试
    const thrownPerf = setupPerformance();
    const thrownFixture = makeDesktopRuntime({
      dispatchImpl: async () => {
        throw new DesktopActionOutcomeUnknownError('连接中断');
      },
    });
    await runDesktopActionLifecycle(
      baseInput(wirePerf(thrownFixture, thrownPerf), makeDeps().deps),
    );
    expect(thrownFixture.dispatch).toHaveBeenCalledTimes(1);
    expect(thrownPerf.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(thrownPerf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'outcome-unknown', resolution: 'outcome-unknown',
    });
  });
});
