import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceDeps } from '@wbfm/core/services';
import { DesktopRunControlRegistry } from '@wbfm/core/services';
import {
  getWebDesktopActionRuntime,
  resetWebDesktopActionForTest,
  wireDesktopPerformance,
} from '../index';

describe('v7.71 U5-2：web 容器角色反馈装配（非写通道 + 统一停止钩子）', () => {
  afterEach(() => {
    resetWebDesktopActionForTest();
  });

  it('装配唯一编排器到运行时；预动作/结果表达经既有 pet 桥发送固定指令；stopPerformance 同步取消', () => {
    const perform = vi.fn(async (_command: unknown) => ({ status: 'completed' }));
    const deps = {
      pet: { capabilities: async () => ({}), perform },
    } as unknown as ServiceDeps;
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1', { runGeneration: 1 });
    const { orchestrator, stopPerformance } = wireDesktopPerformance(deps, runControl);
    expect(getWebDesktopActionRuntime().performance).toBe(orchestrator);

    const scope = { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch };
    const handle = orchestrator.begin({
      gate: {
        actionRequest: {
          runId: 'run-1',
          callId: 'call-1',
          target: { targetId: 'target-opaque', generation: 2 },
        },
      },
      scope,
      hasDispatch: true,
    });
    if (!handle) throw new Error('begin failed');
    expect(perform).toHaveBeenCalledTimes(1);
    expect(perform.mock.calls[0]![0]).toMatchObject({ kind: 'expression', tag: 'neutral' });
    handle.complete(
      { outcome: 'succeeded', grantState: 'succeeded', dispatched: true },
      { status: 'matched', reasonCode: 'EXPECTATION_MATCHED' },
    );
    expect(perform).toHaveBeenCalledTimes(2);
    expect(perform.mock.calls[1]![0]).toMatchObject({
      kind: 'say', text: '完成了', expression: 'joy', tts: false,
    });
    expect(handle.snapshot()?.stage).toBe('completed');

    // 执行尝试后经 stopPerformance（taskRunner/stop-all 同一钩子）同步取消 → outcome-unknown
    const handle2 = orchestrator.begin({
      gate: {
        actionRequest: {
          runId: 'run-1',
          callId: 'call-2',
          target: { targetId: 'target-opaque', generation: 2 },
        },
      },
      scope,
      hasDispatch: true,
    });
    if (!handle2) throw new Error('second begin failed');
    handle2.beginAttempt();
    stopPerformance({ runId: 'run-1', runGeneration: 1, reason: 'run_stopped' });
    expect(handle2.snapshot()).toMatchObject({
      stage: 'outcome-unknown', execution: 'started', resolution: 'outcome-unknown',
    });
    expect(perform.mock.calls.at(-1)![0]).toMatchObject({
      kind: 'say', text: '结果还不确定', expression: 'neutral', tts: false,
    });

    // 无 runId 的全停钩子（stop-all）同样同步取消全部活跃会话
    const handle3 = orchestrator.begin({
      gate: {
        actionRequest: {
          runId: 'run-1',
          callId: 'call-3',
          target: { targetId: 'target-opaque', generation: 2 },
        },
      },
      scope,
      hasDispatch: true,
    });
    if (!handle3) throw new Error('third begin failed');
    stopPerformance({ reason: 'stop_all' });
    expect(handle3.snapshot()).toMatchObject({
      stage: 'cancelled', execution: 'not-started', resolution: 'cancelled',
    });
    expect(orchestrator.activeCount()).toBe(0);
    expect(JSON.stringify(perform.mock.calls)).not.toContain('desktop-write');
  });

  it('停止不等待演出异步清理：pet.perform 挂起时 stop 仍同步落终态；非法来源不生效', () => {
    const perform = vi.fn((_command: unknown) => new Promise(() => undefined));
    const deps = {
      pet: { capabilities: async () => ({}), perform },
    } as unknown as ServiceDeps;
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1', { runGeneration: 1 });
    const { orchestrator, stopPerformance } = wireDesktopPerformance(deps, runControl);
    const scope = { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch };
    const gate = {
      actionRequest: {
        runId: 'run-1', callId: 'call-1', target: { targetId: 'target-opaque', generation: 2 },
      },
    };
    const handle = orchestrator.begin({ gate, scope, hasDispatch: true });
    if (!handle) throw new Error('begin failed');
    handle.beginAttempt();
    stopPerformance({ source: 'bogus' as never, reason: 'bogus', runId: 'run-1' });
    expect(handle.snapshot()?.stage).toBe('awaiting-authorization');
    const started = Date.now();
    stopPerformance({ runId: 'run-1', source: 'user', reason: 'user_cancel' });
    expect(Date.now() - started).toBeLessThan(50);
    expect(handle.snapshot()).toMatchObject({
      stage: 'outcome-unknown', execution: 'started', resolution: 'outcome-unknown',
    });
    expect(orchestrator.activeCount()).toBe(0);
  });
});
