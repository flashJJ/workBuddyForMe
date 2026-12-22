import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createTaskRunCheckpointRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createAgentRunner, type AgentClients } from '../../index';
import {
  START_INPUT,
  collect,
  names,
  outcome,
  scriptedClients,
  subtask,
  verdict,
} from '../agent-runner-harness';
import { disposeRunnerTestDb, setupRunnerTestDb } from './agent-runner-fixtures';

describe('agent-runner-service 计划门控与检查点', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = setupRunnerTestDb();
  });

  afterEach(() => {
    disposeRunnerTestDb(db);
  });

  const startInput = START_INPUT;

  it('M4 HITL：executor 门控帧桥接为 agent_tool_confirm（runId/taskScope 齐全）后正常收敛', async () => {
    const clients = scriptedClients({
      plans: [subtask()],
      verdicts: [verdict('approve')],
    });
    (clients.executor as { run: AgentClients['executor']['run'] }).run = async (input) => {
      input.emitGateConfirm?.({
        callId: 'call-1',
        tool: 'mouse_click',
        permission: 'danger',
        argsSummary: '{"x":100}',
        taskScope: 'task-9',
      });
      return { outcome: outcome(), usage: { promptTokens: 20, completionTokens: 10 }, steps: 1 };
    };
    const repo = createAgentRunRepository(db);
    const events = await collect(createAgentRunner({ repo, clients }).run(startInput));

    const confirm = events.find((e) => e.event === 'agent_tool_confirm');
    expect(confirm).toBeDefined();
    expect(confirm!.data).toMatchObject({
      callId: 'call-1',
      tool: 'mouse_click',
      permission: 'danger',
      taskScope: 'task-9',
    });
    expect(confirm!.data.runId).toBeTruthy();
    // 时序：门控帧在执行阶段下发，早于 executor→reviewer 交接
    const order = names(events);
    const idx = order.indexOf('agent_tool_confirm');
    expect(order.slice(0, idx)).toContain('agent_phase');
    expect(order.slice(idx + 1)).toContain('agent_handoff');
    expect(repo.list()[0]!.status).toBe('done');
  });

  it('reject 裁决：终态 failed/AGENT_REJECTED 但保留交付物', async () => {
    const clients = scriptedClients({
      plans: [subtask()],
      verdicts: [verdict('reject', '前提错误，资料不存在')],
    });
    const repo = createAgentRunRepository(db);
    await collect(createAgentRunner({ repo, clients }).run(startInput));
    const run = repo.list()[0]!;
    expect(run.status).toBe('failed');
    expect(run.errorCode).toBe('AGENT_REJECTED');
    expect(run.errorMessage).toContain('资料不存在');
    expect(run.finalOutcome?.summary).toBe('交付结论');
  });

  it('v4.7 P1：复杂任务先出计划预览，拒绝后不执行', async () => {
    const clients = scriptedClients({
      plans: [{ ...subtask('复杂计划'), acceptance: ['a', 'b', 'c'] }],
      verdicts: [verdict('approve')],
    });
    const repo = createAgentRunRepository(db);
    const events = await collect(
      createAgentRunner({ repo, clients }).run({
        ...startInput,
        planReview: true,
        awaitPlanApproval: async () => 'reject',
      }),
    );
    expect(events.some((event) => event.event === 'agent_plan_preview')).toBe(true);
    expect(clients.execCalls).toBe(0);
    const run = repo.list()[0]!;
    expect(run.status).toBe('cancelled');
    expect(run.errorCode).toBe('AGENT_PLAN_REJECTED');
  });

  it('v4.7 P1：计划批准后继续执行，简单任务不弹预览', async () => {
    const complex = scriptedClients({
      plans: [{ ...subtask('复杂计划'), acceptance: ['a', 'b', 'c'] }],
      verdicts: [verdict('approve')],
    });
    const repo = createAgentRunRepository(db);
    let asked = 0;
    const events = await collect(
      createAgentRunner({ repo, clients: complex }).run({
        ...startInput,
        planReview: true,
        awaitPlanApproval: async () => {
          asked += 1;
          return 'approve';
        },
      }),
    );
    expect(asked).toBe(1);
    expect(events.some((event) => event.event === 'agent_plan_preview')).toBe(true);
    expect(repo.list()[0]!.status).toBe('done');

    const simple = scriptedClients({ plans: [subtask('简单')], verdicts: [verdict('approve')] });
    const simpleRepo = createAgentRunRepository(db);
    await collect(
      createAgentRunner({ repo: simpleRepo, clients: simple }).run({
        ...startInput,
        planReview: true,
        awaitPlanApproval: async () => {
          throw new Error('简单任务不应询问计划');
        },
      }),
    );
    expect(simpleRepo.list()[0]!.status).toBe('done');
  });

  it('v4.7 P1：运行时写检查点，终态后标记不可续跑', async () => {
    const clients = scriptedClients({ plans: [subtask()], verdicts: [verdict('approve')] });
    const repo = createAgentRunRepository(db);
    const checkpoints = createTaskRunCheckpointRepository(db);
    await collect(createAgentRunner({ repo, clients, checkpoints }).run(startInput));
    const run = repo.list()[0]!;
    const checkpoint = checkpoints.getByRunId(run.id)!;
    expect(checkpoint.phase).toBe('reviewing');
    expect(checkpoint.resumable).toBe(false);
    expect(repo.getById(run.id)?.resumable).toBe(false);
  });
});
