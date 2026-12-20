import { describe, expect, it, vi } from 'vitest';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import { runDesktopActionLifecycle } from '../../task-action-flow';
import type { DesktopActionVerification, DesktopActionVerifier } from '../../types';
import { makeDesktopRuntime, makeGateMeta } from '../../__tests__/fixtures';
import { baseInput, makeDeps, setupPerformance, wirePerf } from './u5-2-flow-harness';

describe('v7.71 U5-2：v7.10 生命周期 → 角色反馈真实闭环（仅非写通道，不旁路执行链）', () => {
  it('预动作先于指示/执行且不产生双重 dispatch/授权/票据；结果表达仅来自 succeeded+matched', async () => {
    const perf = setupPerformance();
    const indicator = {
      show: vi.fn(async () => {
        perf.order.push('indicator');
      }),
      cancel: vi.fn(),
    };
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'matched', reasonCode: 'EXPECTATION_MATCHED',
    }));
    const fixture = makeDesktopRuntime({
      indicator,
      verifier,
      indicatorWindowMs: 0,
      dispatchImpl: async () => {
        perf.order.push('dispatch');
        return { ok: true, output: 'opened', summary: '已执行' };
      },
    });
    const prepareSpy = vi.spyOn(fixture.attemptGrants, 'prepare');
    const approveSpy = vi.spyOn(fixture.attemptGrants, 'approve');
    const issueSpy = vi.spyOn(fixture.ticketStore, 'issue');
    const runtime = wirePerf(fixture, perf);
    const { deps } = makeDeps();
    const gate = makeGateMeta('mouse_click', { x: 5, y: 6 });
    const gateSnapshot = JSON.stringify(gate.actionRequest);
    const report = await runDesktopActionLifecycle(baseInput(runtime, deps, { gate }));

    expect(perf.order).toEqual([
      'intent:task.pre-action', 'indicator', 'dispatch', 'intent:task.result-expression',
    ]);
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(prepareSpy).toHaveBeenCalledTimes(1);
    expect(approveSpy).toHaveBeenCalledTimes(1);
    expect(issueSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(gate.actionRequest)).toBe(gateSnapshot);
    expect(report.record.outcome).toBe('succeeded');
    expect(report.verification?.status).toBe('matched');

    expect(perf.intents).toHaveLength(2);
    expect(perf.intents[0]).toMatchObject({
      kind: 'task.pre-action',
      channels: ['gaze', 'face'],
      payload: { phase: 'pre-action', lookAt: gate.actionRequest.target.targetId },
      priority: 20,
      interruptPolicy: 'preempt',
      runId: 'run-1',
      callId: gate.actionRequest.callId,
      targetId: gate.actionRequest.target.targetId,
      observationGeneration: gate.actionRequest.target.generation,
    });
    expect(perf.intents[1]).toMatchObject({
      kind: 'task.result-expression',
      channels: ['subtitle', 'face'],
      payload: { outcome: 'completed', tone: 'success' },
    });
    expect(JSON.stringify(perf.intents)).not.toContain('desktop-write');
    expect(JSON.stringify(perf.intents)).not.toContain('window-bounds');
    expect(perf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'completed',
      execution: 'completed',
      verification: 'passed',
      resolution: 'completed',
    });
  });

  it('预动作发送失败/通道异常不阻断执行链，也不改变授权/目标/结果事实', async () => {
    const perf = setupPerformance();
    const baseEmit = perf.port.emit as ReturnType<typeof vi.fn>;
    baseEmit.mockImplementation((intent: PerformanceIntent) => {
      perf.intents.push(intent);
      if (intent.kind === 'task.pre-action') throw new Error('pet offline');
    });
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'matched', reasonCode: 'EXPECTATION_MATCHED',
    }));
    const fixture = makeDesktopRuntime({ verifier });
    const runtime = wirePerf(fixture, perf);
    const { deps } = makeDeps();
    const report = await runDesktopActionLifecycle(baseInput(runtime, deps));
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(report.record.outcome).toBe('succeeded');
    expect(perf.intents.map((intent) => intent.kind)).toEqual([
      'task.pre-action', 'task.result-expression',
    ]);
    expect(perf.intents[1]?.payload).toEqual({ outcome: 'completed', tone: 'success' });
  });

  it('无真实 dispatch：不产生预动作/结果表达会话，仍由唯一入口失败关闭', async () => {
    const perf = setupPerformance();
    const fixture = makeDesktopRuntime();
    const runtime = wirePerf(fixture, perf);
    delete (runtime as { dispatch?: unknown }).dispatch;
    const { deps } = makeDeps();
    const report = await runDesktopActionLifecycle(baseInput(runtime, deps));
    expect(report.record.dispatched).toBe(false);
    expect(report.record.outcome).toBe('unavailable');
    expect(perf.intents).toHaveLength(0);
    expect(perf.orchestrator.activeCount()).toBe(0);
    expect(perf.orchestrator.terminalSnapshots()).toHaveLength(0);
  });

  it('指示窗口取消：不执行不验证；预动作被取消，结果表达如实 cancelled（未执行）并带最小审计关联', async () => {
    const perf = setupPerformance();
    const controller = new AbortController();
    const indicator = {
      show: vi.fn(async () => {
        controller.abort();
      }),
      cancel: vi.fn(async () => undefined),
    };
    const verifier: DesktopActionVerifier = vi.fn();
    const fixture = makeDesktopRuntime({ indicator, verifier, indicatorWindowMs: 5_000 });
    const runtime = wirePerf(fixture, perf);
    const { deps, audits } = makeDeps();
    const report = await runDesktopActionLifecycle(
      baseInput(runtime, deps, { signal: controller.signal }),
    );
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(verifier).not.toHaveBeenCalled();
    expect(perf.cancelledIds).toEqual(['tp:opaque-1:pre-action']);
    expect(perf.intents[1]?.payload).toEqual({ outcome: 'cancelled', tone: 'neutral' });
    expect(perf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'cancelled', execution: 'not-started', resolution: 'cancelled',
    });
    expect(report.record.outcome).toBe('cancelled');
    const cancelledAudit = audits.find((item) => item.kind === 'action_ticket_cancelled');
    expect(cancelledAudit?.outcome).toContain('perfIntent:tp:');
    expect(cancelledAudit?.outcome).toContain('perfActivity:ta:');
    expect(cancelledAudit?.outcome).toMatch(/perfCall:[0-9a-f]{8}/);
    expect(cancelledAudit?.outcome).not.toContain('call-1');
    expect(JSON.stringify(audits)).not.toMatch(/ticket-test-|grantId|ticketId|WBFM_TOKEN|Bearer/);
  });

  it('执行中收到停止：如实 outcome-unknown（不谎称未执行/completed），迟到复核不改写终态', async () => {
    const perf = setupPerformance();
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => ({
      status: 'matched', reasonCode: 'EXPECTATION_MATCHED',
    }));
    const fixture = makeDesktopRuntime({
      verifier,
      dispatchImpl: async () => {
        perf.runControl.stopRun('run-1', { runGeneration: 1 });
        return { ok: true, output: 'done', summary: '已执行' };
      },
    });
    const runtime = wirePerf(fixture, perf);
    const { deps } = makeDeps();
    const report = await runDesktopActionLifecycle(baseInput(runtime, deps));
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(report.result.ok).toBe(true);
    expect(perf.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(perf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'outcome-unknown', execution: 'started', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    expect(perf.intents.filter((intent) => intent.kind === 'task.result-expression')).toHaveLength(1);
  });

  it('复核中收到停止（有界复验前）：取消必须 outcome-unknown 且保留 execution=completed', async () => {
    const perf = setupPerformance();
    let verified = 0;
    const verifier: DesktopActionVerifier = vi.fn(async (): Promise<DesktopActionVerification> => {
      verified += 1;
      perf.runControl.stopRun('run-1', { runGeneration: 1 });
      return { status: 'matched', reasonCode: 'EXPECTATION_MATCHED' };
    });
    const fixture = makeDesktopRuntime({ verifier });
    const runtime = wirePerf(fixture, perf);
    const { deps } = makeDeps();
    await runDesktopActionLifecycle(baseInput(runtime, deps));
    expect(verified).toBe(1);
    expect(perf.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(perf.orchestrator.terminalSnapshots()[0]).toMatchObject({
      stage: 'outcome-unknown', execution: 'completed', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    expect(
      perf.intents.some(
        (intent) => intent.payload && (intent.payload as { outcome?: string }).outcome === 'completed',
      ),
    ).toBe(false);
  });
});
