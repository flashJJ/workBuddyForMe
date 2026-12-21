import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import type { TaskPerformanceFeedbackPort } from '../types';

function setup(pruneIntervalMs = 10_000) {
  vi.useFakeTimers();
  let now = 1_000;
  const runControl = new DesktopRunControlRegistry();
  const state = runControl.beginRun('run-1', { runGeneration: 1 });
  const intents: PerformanceIntent[] = [];
  let seq = 0;
  const port: TaskPerformanceFeedbackPort = {
    emit: vi.fn((intent: PerformanceIntent) => { intents.push(intent); }),
  };
  const orchestrator = createTaskPerformanceOrchestrator({
    port,
    runControl,
    now: () => now,
    generateId: () => `opaque-${++seq}`,
    pruneIntervalMs,
  });
  const scope = { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch };
  const gate = {
    actionRequest: { runId: 'run-1', callId: 'call-1', target: { targetId: 'target-opaque-1', generation: 3 } },
  };
  return { orchestrator, intents, scope, gate, advanceNow: (ms: number) => { now += ms; } };
}

describe('v7.71 U5-2 残余 P2：活动会话 TTL 定时清扫', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('未到 TTL 不误清；到期后自动取消并停止清扫定时器（不再只依赖下一次 begin）', () => {
    const h = setup();
    const handle = h.orchestrator.begin({ gate: h.gate, scope: h.scope, hasDispatch: true });
    expect(handle).not.toBeNull();
    expect(h.orchestrator.activeCount()).toBe(1);
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1);

    h.advanceNow(299_000); // 距 createdAt 299s，尚未到期
    vi.advanceTimersByTime(10_000);
    expect(h.orchestrator.activeCount()).toBe(1);
    expect(h.intents.some((intent) => intent.kind === 'task.result-expression')).toBe(false);

    h.advanceNow(1_001); // 距 createdAt > 300s
    vi.advanceTimersByTime(10_000);
    expect(h.orchestrator.activeCount()).toBe(0);
    expect(handle?.snapshot()).toMatchObject({
      stage: 'cancelled', resolution: 'cancelled', execution: 'not-started', reason: 'session-expired',
    });
    expect(h.intents.some(
      (intent) => intent.kind === 'task.result-expression' &&
        (intent.payload as { outcome?: string }).outcome === 'cancelled',
    )).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('dispose 清理活动会话与定时器，之后推进时钟无残留动作', () => {
    const h = setup();
    const handle = h.orchestrator.begin({ gate: h.gate, scope: h.scope, hasDispatch: true });
    expect(handle).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    h.orchestrator.dispose();
    expect(h.orchestrator.activeCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(handle?.snapshot()?.stage).toBe('cancelled');
    vi.advanceTimersByTime(60_000);
    expect(h.intents.filter((intent) => intent.kind === 'task.result-expression')).toHaveLength(1);
  });
});
