import { describe, expect, it, vi } from 'vitest';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';

const gateFor = (callId: string) => ({
  actionRequest: { runId: 'run-1', callId, target: { targetId: 'target-1', generation: 1 } },
});

describe('v7.71 U5-2：编排器生命周期、TTL 清理与结果表达取消', () => {
  it('TTL 过期清理孤儿会话：下次 begin 前取消未完成会话并移除活跃登记', () => {
    let clock = 1_000;
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1');
    const intents: PerformanceIntent[] = [];
    const orchestrator = createTaskPerformanceOrchestrator({
      port: { emit: (intent) => { intents.push(intent); } },
      runControl,
      now: () => clock,
      generateId: (() => {
        let seq = 0;
        return () => `opaque-${++seq}`;
      })(),
    });
    const scope = { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch };
    const first = orchestrator.begin({ gate: gateFor('call-1'), scope, hasDispatch: true });
    const second = orchestrator.begin({ gate: gateFor('call-2'), scope, hasDispatch: true });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(orchestrator.activeCount()).toBe(2);
    expect(orchestrator.stopRun('run-1', { source: 'user', reason: 'x', runGeneration: 1 })).toBe(2);

    // 新会话 call-3 之后推进时钟，仅靠下一次 begin 的 TTL 清理取消过期孤儿会话
    const third = orchestrator.begin({ gate: gateFor('call-3'), scope, hasDispatch: true });
    expect(third).not.toBeNull();
    clock += 300_001;
    const fourth = orchestrator.begin({ gate: gateFor('call-4'), scope, hasDispatch: true });
    expect(fourth).not.toBeNull();
    expect(orchestrator.activeCount()).toBe(1);
    expect(third?.snapshot()).toMatchObject({ stage: 'cancelled', resolution: 'cancelled' });
    expect(intents.filter((intent) => intent.callId === 'call-3' && intent.kind === 'task.result-expression'))
      .toHaveLength(1);
  });

  it('结果表达阶段收到停止：按已验证结果完成，不重复发 Intent、不被取消覆盖', () => {
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1');
    const intents: PerformanceIntent[] = [];
    let orchestrator: ReturnType<typeof createTaskPerformanceOrchestrator> | null = null;
    orchestrator = createTaskPerformanceOrchestrator({
      port: {
        emit: (intent) => {
          intents.push(intent);
          if (intent.kind === 'task.result-expression') {
            orchestrator?.stopAll({ source: 'user', reason: 'user_cancel' });
          }
        },
      },
      runControl,
      now: () => 1,
    });
    const handle = orchestrator.begin({
      gate: gateFor('call-1'),
      scope: { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch },
      hasDispatch: true,
    });
    if (!handle) throw new Error('begin failed');
    handle.complete(
      { outcome: 'succeeded', grantState: 'succeeded', dispatched: true },
      { status: 'matched', reasonCode: 'MATCHED' },
    );
    expect(handle.snapshot()).toMatchObject({
      stage: 'completed', execution: 'completed', verification: 'passed', resolution: 'completed',
    });
    expect(intents.filter((intent) => intent.kind === 'task.result-expression')).toHaveLength(1);
    expect(intents[1]?.payload).toEqual({ outcome: 'completed', tone: 'success' });
    expect(intents.flatMap((intent) => intent.kind)).not.toContain('cancel');
  });

  it('取消来源非法/伪造时直接拒绝，不推进也不污染历史', () => {
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1');
    const intents: PerformanceIntent[] = [];
    const orchestrator = createTaskPerformanceOrchestrator({
      port: { emit: vi.fn((intent: PerformanceIntent) => { intents.push(intent); }) },
      runControl,
      now: () => 1,
    });
    const handle = orchestrator.begin({
      gate: gateFor('call-1'),
      scope: { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch },
      hasDispatch: true,
    });
    if (!handle) throw new Error('begin failed');
    handle.cancel({ source: 'bogus' as never, reason: 'x' });
    expect(handle.snapshot()?.stage).toBe('awaiting-authorization');
    expect(JSON.stringify(handle.snapshot()?.history)).not.toContain('bogus');
    handle.cancel({ source: 'emergency-stop', reason: 'stop_all' });
    expect(handle.snapshot()).toMatchObject({ stage: 'cancelled', resolution: 'cancelled' });
    expect(handle.snapshot()?.history.some((item) => item.event === 'cancel:emergency-stop')).toBe(true);
    expect(intents).toHaveLength(2);
  });
});
