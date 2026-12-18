import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createDatabase,
  createTaskRunRepository,
  parseTaskStepDispatchEnvelope,
  TASK_STEP_INTERRUPTED_BEFORE_DISPATCH_ERROR,
  TASK_STEP_OUTCOME_UNKNOWN_ERROR,
  type DatabaseInstance,
  type TaskStepDispatchEnvelope,
} from '@wbfm/database';
import { createAuditService } from '../../governance/audit';
import { recoverInterruptedRunJobs, convergeOrphanTaskRun } from './run-recovery';

const DISPATCH_ENVELOPE: TaskStepDispatchEnvelope = {
  schema: 'wbfm.dispatch.v1',
  state: 'dispatched',
  attemptId: 'attempt-1',
  route: '/input/click',
  ticketHashPrefix: 'a1b2c3d4',
  bodyHashPrefix: '0123456789ab',
  runGeneration: 1,
  stopEpoch: 1,
  persistedAt: '2026-12-19T00:00:00.000Z',
};

describe('v2.8 重启恢复', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase();
    const ts = '2026-10-29T00:00:00.000Z';
    db.prepare(
      `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`,
    ).run(ts, ts);
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`,
    ).run(ts, ts);
  });

  afterEach(() => db.close());

  it('非终态任务收敛为 stopped(interrupted)，协作收敛为 cancelled', () => {
    const tasks = createTaskRunRepository(db);
    const queued = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'Q', maxSteps: 3 });
    const running = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'R', maxSteps: 3 });
    tasks.updateRunStatus(running.id, 'running');
    const paused = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'P', maxSteps: 3 });
    tasks.updateRunStatus(paused.id, 'paused');
    const done = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'D', maxSteps: 3 });
    tasks.updateRunStatus(done.id, 'completed', 'completed');

    const agents = createAgentRunRepository(db);
    const agent = agents.create({ assistantId: 'a1', goal: '协作' });

    const result = recoverInterruptedRunJobs(db);
    expect(result.tasks).toBe(3);
    expect(result.agents).toBe(1);

    for (const id of [queued.id, running.id, paused.id]) {
      const run = tasks.getRun(id)!;
      expect(run.status).toBe('stopped');
      expect(run.stopReason).toBe('interrupted');
      expect(run.finishedAt).toBeTruthy();
    }
    expect(tasks.getRun(done.id)!.status).toBe('completed');
    expect(agents.getById(agent.id)!.status).toBe('cancelled');
    expect(agents.getById(agent.id)!.errorCode).toBe('INTERRUPTED');

    // 幂等：再次调用不再改动
    expect(recoverInterruptedRunJobs(db)).toEqual({ tasks: 0, agents: 0 });
  });

  it('convergeOrphanTaskRun 只收敛单条非终态运行', () => {
    const tasks = createTaskRunRepository(db);
    const run = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'R', maxSteps: 3 });
    tasks.updateRunStatus(run.id, 'running');
    expect(convergeOrphanTaskRun(db, run.id)).toBe(true);
    expect(tasks.getRun(run.id)!.stopReason).toBe('interrupted');
    expect(convergeOrphanTaskRun(db, run.id)).toBe(false);
  });

  it('v7.10 TR-0.5：重启恢复区分 dispatched（outcome_unknown）与未提交步骤并写审计', () => {
    const tasks = createTaskRunRepository(db);
    const audit = createAuditService(db);
    const run = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'R', maxSteps: 3 });
    tasks.updateRunStatus(run.id, 'running');
    const dispatched = tasks.addStep({
      runId: run.id,
      stepIndex: 1,
      kind: 'action',
      toolName: 'mouse_click',
    });
    expect(tasks.markStepDispatched(dispatched.id, DISPATCH_ENVELOPE)).toBe(true);
    const pending = tasks.addStep({
      runId: run.id,
      stepIndex: 2,
      kind: 'action',
      toolName: 'keyboard_type',
    });
    const observe = tasks.addStep({ runId: run.id, stepIndex: 3, kind: 'observe' });

    const result = recoverInterruptedRunJobs(db, audit);
    expect(result.tasks).toBe(1);
    const steps = tasks.listSteps(run.id);
    const byId = (id: string) => steps.find((s) => s.id === id)!;

    // 有提交点标记：可能已执行，标 outcome_unknown 且保留信封，不得伪造成功
    expect(byId(dispatched.id).status).toBe('failed');
    expect(byId(dispatched.id).error).toBe(TASK_STEP_OUTCOME_UNKNOWN_ERROR);
    expect(parseTaskStepDispatchEnvelope(byId(dispatched.id).resultJson)).toEqual(
      DISPATCH_ENVELOPE,
    );
    // 无提交点标记：确定未发出，按未提交失败结束
    expect(byId(pending.id).status).toBe('failed');
    expect(byId(pending.id).error).toBe(TASK_STEP_INTERRUPTED_BEFORE_DISPATCH_ERROR);
    expect(byId(pending.id).resultJson).toBe('');
    // 观察步不写入提交点，保持既有恢复语义
    expect(byId(observe.id).status).toBe('running');

    const events = audit.list({ kind: 'action_outcome_unknown', limit: 50 }).events;
    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.actor).toBe('system');
    expect(event.runId).toBe(run.id);
    expect(event.tool).toBe('mouse_click');
    expect(event.reasonCode).toBe('INTERRUPTED_AFTER_DISPATCH');
    expect(event.outcome).toContain('source:recovery');
    expect(event.outcome).toContain('attempt:attempt-1');
    expect(event.outcome).toContain('route:/input/click');
    expect(event.outcome).toContain('ticket:a1b2c3d4');
    expect(event.outcome).toContain('body:0123456789ab');
    expect(event.outcome).not.toContain('ticketId');

    // 幂等：再次恢复不改步骤、不追加审计
    expect(recoverInterruptedRunJobs(db, audit)).toEqual({ tasks: 0, agents: 0 });
    expect(audit.list({ kind: 'action_outcome_unknown', limit: 50 }).events).toHaveLength(1);
  });

  it('v7.10 TR-0.5：convergeOrphanTaskRun 同样不把 dispatched 步骤写成未提交取消', () => {
    const tasks = createTaskRunRepository(db);
    const audit = createAuditService(db);
    const run = tasks.createRun({ conversationId: 'c1', assistantId: 'a1', goal: 'R', maxSteps: 3 });
    tasks.updateRunStatus(run.id, 'running');
    const dispatched = tasks.addStep({
      runId: run.id,
      stepIndex: 1,
      kind: 'action',
      toolName: 'window_focus',
    });
    expect(tasks.markStepDispatched(dispatched.id, DISPATCH_ENVELOPE)).toBe(true);
    const pending = tasks.addStep({ runId: run.id, stepIndex: 2, kind: 'action' });

    expect(convergeOrphanTaskRun(db, run.id, audit)).toBe(true);
    const steps = tasks.listSteps(run.id);
    const dispatchedStep = steps.find((s) => s.id === dispatched.id)!;
    const pendingStep = steps.find((s) => s.id === pending.id)!;
    expect(dispatchedStep.status).toBe('failed');
    expect(dispatchedStep.error).toBe(TASK_STEP_OUTCOME_UNKNOWN_ERROR);
    expect(parseTaskStepDispatchEnvelope(dispatchedStep.resultJson)).toEqual(DISPATCH_ENVELOPE);
    expect(pendingStep.status).toBe('failed');
    expect(pendingStep.error).toBe(TASK_STEP_INTERRUPTED_BEFORE_DISPATCH_ERROR);
    expect(audit.list({ kind: 'action_outcome_unknown', limit: 50 }).events).toHaveLength(1);

    // 第二次收敛返回 false 且不重复写审计
    expect(convergeOrphanTaskRun(db, run.id, audit)).toBe(false);
    expect(audit.list({ kind: 'action_outcome_unknown', limit: 50 }).events).toHaveLength(1);
  });
});
