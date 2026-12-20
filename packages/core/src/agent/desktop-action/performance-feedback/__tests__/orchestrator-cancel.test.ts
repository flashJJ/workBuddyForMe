import { describe, expect, it, vi } from 'vitest';
import type { PerformanceIntent, TaskPerformanceState } from '@wbfm/shared/schemas';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import type { TaskPerformanceFeedbackPort, TaskPerformanceHandle } from '../types';

const GATE = {
  actionRequest: {
    runId: 'run-1',
    callId: 'call-1',
    target: { targetId: 'target-opaque-1', generation: 3 },
  },
};

function setup() {
  const runControl = new DesktopRunControlRegistry();
  const state = runControl.beginRun('run-1', { runGeneration: 1 });
  const intents: PerformanceIntent[] = [];
  const cancelled: string[] = [];
  const port: TaskPerformanceFeedbackPort = {
    emit: vi.fn((intent: PerformanceIntent) => {
      intents.push(intent);
    }),
    cancel: vi.fn((intentId: string) => {
      cancelled.push(intentId);
    }),
  };
  let seq = 0;
  const orchestrator = createTaskPerformanceOrchestrator({
    port,
    runControl,
    now: () => 2000,
    generateId: () => `opaque-${++seq}`,
  });
  orchestrator.attachRunControl(runControl);
  const scope = { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch };
  return { runControl, state, intents, cancelled, port, orchestrator, scope };
}

function beginOrThrow(h: ReturnType<typeof setup>): TaskPerformanceHandle {
  const handle = h.orchestrator.begin({ gate: GATE, scope: h.scope, hasDispatch: true });
  if (!handle) throw new Error('begin failed');
  return handle;
}

describe('v7.71 U5-2：编排器关联最小化、取消诚实性与停止根路径（门禁 10/11/13/17/18）', () => {
  it('begin fail-closed：无 dispatch、未登记/已停止 run、代际或 stopEpoch 不一致、重复 call 均不产生会话/Intent', () => {
    const h = setup();
    const { orchestrator } = h;
    expect(orchestrator.begin({ gate: GATE, scope: h.scope, hasDispatch: false })).toBeNull();
    expect(orchestrator.begin({
      gate: { actionRequest: { ...GATE.actionRequest, runId: 'run-unknown' } },
      scope: { ...h.scope, runId: 'run-unknown' },
      hasDispatch: true,
    })).toBeNull();
    expect(orchestrator.begin({
      gate: GATE,
      scope: { ...h.scope, runGeneration: 2 },
      hasDispatch: true,
    })).toBeNull();
    h.runControl.stopRun('run-1');
    expect(orchestrator.begin({ gate: GATE, scope: h.scope, hasDispatch: true })).toBeNull();
    expect(h.intents).toHaveLength(0);
    expect(orchestrator.activeCount()).toBe(0);

    // 已登记 run 但 scope 携带伪造的 stopEpoch/外部字段：只认 runControl 当前值。
    const h2 = setup();
    const forgedScope = { ...h2.scope, stopEpoch: 99, stopEpochOverride: 99 } as never;
    const handle = h2.orchestrator.begin({ gate: GATE, scope: forgedScope, hasDispatch: true });
    expect(handle).not.toBeNull();
    expect(handle?.snapshot()?.association.stopEpoch).toBe(h2.state.stopEpoch);
    // 重复 callId 不得并发双会话
    expect(h2.orchestrator.begin({ gate: GATE, scope: h2.scope, hasDispatch: true })).toBeNull();
  });

  it('取消矩阵：预动作阶段取消=not-started cancelled；执行尝试/复核中取消=outcome-unknown 且保留 execution', () => {
    // 1) 预动作/等待授权（尚未 beginAttempt）：可证明未发出 → cancelled
    const h1 = setup();
    const handle1 = beginOrThrow(h1);
    expect(handle1.snapshot()).toMatchObject({
      stage: 'awaiting-authorization', execution: 'not-started', authorization: 'none',
    });
    h1.orchestrator.stopRun('run-1', { source: 'user', reason: 'user_cancel' });
    expect(h1.cancelled).toEqual(['tp:opaque-1:pre-action']);
    expect(h1.intents.map((intent) => intent.kind)).toEqual(['task.pre-action', 'task.result-expression']);
    expect(h1.intents[1]?.payload).toEqual({ outcome: 'cancelled', tone: 'neutral' });
    expect(handle1.snapshot()).toMatchObject({
      stage: 'cancelled', execution: 'not-started', verification: 'skipped', resolution: 'cancelled',
    });
    // 终态不可变：迟到完整记录/取消不再推进或发出新 Intent
    handle1.complete(
      { outcome: 'succeeded', grantState: 'succeeded', dispatched: true },
      { status: 'matched', reasonCode: 'MATCHED' },
    );
    h1.orchestrator.stopAll({ source: 'emergency-stop', reason: 'stop_all' });
    expect(h1.intents).toHaveLength(2);
    expect(handle1.snapshot()?.stage).toBe('cancelled');

    // 2) 已进入执行尝试（尚未拿到记录）：不得声称未执行 → outcome-unknown，execution=started
    const h2 = setup();
    const handle2 = beginOrThrow(h2);
    handle2.beginAttempt();
    h2.orchestrator.stopRun('run-1', { source: 'emergency-stop', reason: 'stop_all' });
    expect(handle2.snapshot()).toMatchObject({
      stage: 'outcome-unknown', execution: 'started', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    expect(h2.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    handle2.complete(
      { outcome: 'succeeded', grantState: 'succeeded', dispatched: true },
      { status: 'matched', reasonCode: 'MATCHED' },
    );
    expect(h2.intents).toHaveLength(2);
    expect(handle2.snapshot()?.stage).toBe('outcome-unknown');

    // 3) verifying（已收到 completed 回执、只读复核进行中）：取消必须 outcome-unknown 且保留 execution=completed
    const h3 = setup();
    const handle3 = beginOrThrow(h3);
    handle3.beginAttempt();
    handle3.beginVerifying({ outcome: 'succeeded', grantState: 'succeeded', dispatched: true });
    expect(handle3.snapshot()).toMatchObject({
      stage: 'verifying', execution: 'completed', verification: 'pending',
    });
    h3.orchestrator.stopRun('run-1', { source: 'user', reason: 'user_cancel' });
    expect(handle3.snapshot()).toMatchObject({
      stage: 'outcome-unknown', execution: 'completed', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    expect(h3.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    handle3.complete(
      { outcome: 'succeeded', grantState: 'succeeded', dispatched: true },
      { status: 'matched', reasonCode: 'MATCHED' },
    );
    expect(h3.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(handle3.snapshot()?.stage).toBe('outcome-unknown');
  });

  it('取消身份/代际：跨 run、错 runGeneration 的停止不触碰当前会话；新代际不受旧代际停止影响', () => {
    const h = setup();
    const handle = beginOrThrow(h);
    expect(h.orchestrator.stopRun('other-run', { source: 'user', reason: 'x' })).toBe(0);
    expect(h.orchestrator.stopRun('run-1', {
      source: 'user', reason: 'old-generation', runGeneration: 99,
    })).toBe(0);
    expect(h.orchestrator.activeCount()).toBe(1);
    expect(handle.snapshot()?.stage).toBe('awaiting-authorization');

    // 停止旧代际（generation=1）：经 runControl 根路径同步取消属于该代际的会话
    h.runControl.stopRun('run-1', { runGeneration: 1 });
    expect(handle.snapshot()?.stage).toBe('cancelled');

    // 新代际会话与旧 finally 清理/旧 generation stop 隔离
    const next = h.runControl.beginRun('run-1');
    expect(next.runGeneration).toBe(2);
    const handle2 = h.orchestrator.begin({
      gate: GATE,
      scope: { runId: 'run-1', runGeneration: next.runGeneration, stopEpoch: next.stopEpoch },
      hasDispatch: true,
    });
    expect(handle2).not.toBeNull();
    // 旧代际取消/迟到事件不影响新会话
    h.orchestrator.stopRun('run-1', { source: 'run-cancel', reason: 'gen1-late', runGeneration: 1 });
    expect(h.orchestrator.activeCount()).toBe(1);
    expect(handle2?.snapshot()?.stage).toBe('awaiting-authorization');
    expect(handle2?.snapshot()?.association.generation).toBe(2);
    // stopAll 使用 runControl 推进后的新 stopEpoch，落 outcome-unknown
    handle2?.beginAttempt();
    h.runControl.stopAll();
    expect(handle2?.snapshot()).toMatchObject({
      stage: 'outcome-unknown', resolution: 'outcome-unknown',
      association: { generation: 2, stopEpoch: next.stopEpoch + 1 },
    });
  });

  it('runControl 停止监听：同步触发、幂等解绑、异常不阻断；releaseRun 自然终态不触发停止', () => {
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1');
    const events: Array<{ runId: string; reason: string; stopEpoch: number; source: string }> = [];
    const detach = runControl.registerStopListener((event) => {
      events.push({ runId: event.runId, reason: event.reason, stopEpoch: event.stopEpoch, source: event.source });
    });
    const throwing = runControl.registerStopListener(() => {
      throw new Error('listener boom');
    });
    expect(() => runControl.releaseRun('run-1', state.runGeneration)).not.toThrow();
    expect(events).toHaveLength(0);

    const second = runControl.beginRun('run-1');
    const t0 = Date.now();
    runControl.stopRun('run-1');
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(50);
    expect(events).toEqual([{
      runId: 'run-1', reason: 'run_stopped', stopEpoch: second.stopEpoch + 1, source: 'run-cancel',
    }]);
    // 幂等：已停止再次 stopRun 不重复触发
    runControl.stopRun('run-1');
    expect(events).toHaveLength(1);
    detach();
    throwing();
    runControl.stopAll('stage-mutex');
    expect(events).toHaveLength(1);
    expect(() => runControl.stopAll('bogus' as never)).toThrow(/非法取消来源/);
  });

  it('隐私/最小化：Intent/状态/审计关联仅不透明 ID 与最小载荷，不含票据/授权/正文/路径/标题', () => {
    const h = setup();
    const sensitive = [
      'ticket-secret-123', 'grant-secret-456', 'WBFM_TOKEN', 'Bearer', 'C:\\Users\\secret\\file.txt',
      'https://secret.example/path', 'window title secret', 'input-value-secret',
    ];
    const gate = {
      ...GATE,
      actionRequest: {
        ...GATE.actionRequest,
        title: 'window title secret',
        url: 'https://secret.example/path',
        args: { input: 'input-value-secret', path: 'C:\\Users\\secret\\file.txt' },
      },
      targetSummary: 'window title secret',
      actionApproval: { kind: 'hitl' },
    };
    const handle = h.orchestrator.begin({ gate: gate as never, scope: h.scope, hasDispatch: true });
    if (!handle) throw new Error('begin failed');
    handle.complete(
      {
        outcome: 'succeeded',
        grantState: 'succeeded',
        dispatched: true,
        guardErrorCode: 'desktop_write_unavailable',
      },
      { status: 'matched', reasonCode: 'EXPECTATION_MATCHED' },
    );
    const serialized = JSON.stringify({
      intents: h.intents,
      terminals: h.orchestrator.terminalSnapshots(),
      snapshot: handle.snapshot(),
      auditSuffix: handle.auditSuffix,
    });
    for (const secret of sensitive) expect(serialized).not.toContain(secret);
    for (const forbidden of ['grantRef', 'ticketRef', 'ticketId', 'grantId', 'approved: true']) {
      expect(serialized).not.toContain(forbidden);
    }
    // reason 为自由/敏感文本时被清洗为固定短 code，不进入状态/Intent
    const h2 = setup();
    const handle2 = beginOrThrow(h2);
    h2.orchestrator.stopRun('run-1', {
      source: 'user', reason: 'https://secret.example/path?token=WBFM_TOKEN',
    });
    expect(handle2.snapshot()?.reason).toBe('cancelled');
    expect(JSON.stringify({ snap: handle2.snapshot(), intents: h2.intents }))
      .not.toContain('WBFM_TOKEN');
    expect(handle.snapshot()?.association).toMatchObject({
      runId: 'run-1',
      callId: 'call-1',
      targetId: 'target-opaque-1',
      observationGeneration: 3,
      generation: 1,
      stopEpoch: 1,
    });
    expect(handle.intentId).toMatch(/^tp:/);
    expect(handle.activityId).toMatch(/^ta:/);
    expect(handle.auditSuffix).toContain('perfIntent:tp:');
    expect(handle.auditSuffix).toContain('perfActivity:ta:');
    expect(handle.auditSuffix).toMatch(/perfCall:[0-9a-f]{8}/);
    expect(handle.auditSuffix).not.toContain('call-1');
    expect(handle.auditSuffix).not.toContain('ticket');
    expect(handle.auditSuffix).not.toContain('grant');

    for (const intent of h.intents) {
      expect(intent.channels.every((channel) => channel === 'gaze' || channel === 'face' || channel === 'subtitle')).toBe(true);
      expect(intent.channels).not.toContain('desktop-write');
      expect(intent.channels).not.toContain('window-bounds');
      expect(intent.payload).not.toHaveProperty('focus');
      expect(intent.payload).not.toHaveProperty('speaker');
      expect(intent.payload).not.toHaveProperty('speech');
      const keys = Object.keys(intent.payload as Record<string, unknown>);
      if (intent.kind === 'task.pre-action') {
        expect(intent.channels).toEqual(['gaze', 'face']);
        expect(keys.sort()).toEqual(['lookAt', 'phase']);
      } else {
        expect(intent.channels).toEqual(['subtitle', 'face']);
        expect(keys.sort()).toEqual(['outcome', 'tone']);
      }
    }
    // 状态历史有界且不含真实票据/授权引用
    const state = handle.snapshot() as TaskPerformanceState;
    expect(state.history.length).toBeLessThanOrEqual(64);
    expect(JSON.stringify(state)).not.toContain('grant');
    expect(JSON.stringify(state)).not.toContain('ticket');
    expect(h.orchestrator.terminalSnapshots().length).toBe(1);
  });
});
