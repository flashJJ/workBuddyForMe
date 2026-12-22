import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAgentRunRepository, type DatabaseInstance } from '@wbfm/database';
import { createAgentRunner, type AgentRunEvent } from '../index';
import { toModelTexts } from '../../i18n/system-text';
import {
  START_INPUT,
  collect,
  handoffPairs,
  names,
  outcome,
  scriptedClients,
  subtask,
  verdict,
} from './agent-runner-harness';
import { disposeRunnerTestDb, setupRunnerTestDb } from './__tests__/agent-runner-fixtures';

describe('agent-runner-service 协作五场景', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = setupRunnerTestDb();
  });

  afterEach(() => {
    disposeRunnerTestDb(db);
  });

  const startInput = START_INPUT;

  it('场景①一次通过：三角色各一次，交接序列与终态正确', async () => {
    const clients = scriptedClients({
      plans: [subtask('首轮')],
      verdicts: [verdict('approve')],
    });
    const repo = createAgentRunRepository(db);
    const events = await collect(createAgentRunner({ repo, clients }).run(startInput));

    expect(handoffPairs(events)).toEqual([
      'planner→executor',
      'executor→reviewer',
      'reviewer→user',
    ]);
    const phases = events
      .filter((e): e is Extract<AgentRunEvent, { event: 'agent_phase' }> => e.event === 'agent_phase')
      .map((e) => `${e.data.role ?? '-'}:${e.data.phase}`);
    expect(phases).toContain('planner:planning');
    expect(phases).toContain('executor:executing');
    expect(phases).toContain('reviewer:reviewing');
    expect(phases.at(-1)).toBe('-:done');

    const run = repo.list()[0]!;
    expect(run.status).toBe('done');
    expect(run.roundNo).toBe(0);
    expect(run.finalOutcome?.summary).toBe('交付结论');
    expect(run.totalTokens).toBe(15 + 30 + 12);
    expect(repo.listHandoffs(run.id)).toHaveLength(3);
    // v4.7 P2 观测：每个角色的 token 用量随交接落库
    expect(repo.listHandoffs(run.id).map((handoff) => handoff.payload.usage)).toEqual([
      { promptTokens: 10, completionTokens: 5 },
      { promptTokens: 20, completionTokens: 10 },
      { promptTokens: 8, completionTokens: 4 },
    ]);
    expect(clients.planCalls).toBe(1);
    expect(clients.execCalls).toBe(1);
    expect(clients.reviewCalls).toBe(1);
  });

  it('v4.9：三角色各发一条上下文场景快照事件', async () => {
    const clients = scriptedClients({
      plans: [subtask('首轮')],
      verdicts: [verdict('approve')],
      withContextStats: true,
    });
    const repo = createAgentRunRepository(db);
    const events = await collect(createAgentRunner({ repo, clients }).run(startInput));
    const snapshots = events.filter(
      (e): e is Extract<AgentRunEvent, { event: 'context_scene_snapshot' }> =>
        e.event === 'context_scene_snapshot',
    );
    expect(snapshots.map((e) => e.data.role)).toEqual(['planner', 'executor', 'reviewer']);
    expect(new Set(snapshots.map((e) => e.data.scene))).toEqual(
      new Set(['collab_plan', 'collab_exec', 'collab_review']),
    );
    const run = repo.list()[0]!;
    expect(snapshots.every((e) => e.data.runId === run.id)).toBe(true);
    expect(snapshots.every((e) => e.data.promptTokens <= e.data.budgetTokens)).toBe(true);
  });

  it('场景②返工一次后通过：第二轮 planner 重派、2 轮交接、共 5 条交接', async () => {
    const clients = scriptedClients({
      plans: [subtask('第一版'), subtask('修订版')],
      verdicts: [verdict('revise', '缺证据'), verdict('approve')],
      outcomes: [outcome('粗糙结论'), outcome('完善结论')],
    });
    const repo = createAgentRunRepository(db);
    const events = await collect(createAgentRunner({ repo, clients }).run(startInput));

    expect(handoffPairs(events)).toEqual([
      'planner→executor',
      'executor→reviewer',
      'reviewer→planner',
      'planner→executor',
      'executor→reviewer',
      'reviewer→user',
    ]);
    const run = repo.list()[0]!;
    expect(run.status).toBe('done');
    expect(run.roundNo).toBe(1);
    expect(run.finalOutcome?.summary).toBe('完善结论');
    // 第二轮 planner 上下文应含首轮审查
    expect(clients.planCalls).toBe(2);
  });

  it('场景③reject 超轮次：maxRounds=1 时 revise 终态 budget_exceeded 并交付最佳结果+未竟注记', async () => {
    const clients = scriptedClients({
      plans: [subtask()],
      verdicts: [verdict('revise', '永远不达标')],
    });
    const repo = createAgentRunRepository(db);
    await collect(
      createAgentRunner({ repo, clients }).run({ ...startInput, budget: { maxRounds: 1 } }),
    );

    const run = repo.list()[0]!;
    expect(run.status).toBe('budget_exceeded');
    expect(run.errorCode).toBe('AGENT_BUDGET_EXCEEDED');
    expect(toModelTexts(run.finalOutcome?.unfinished ?? []).join()).toContain('预算触顶');
  });

  it('场景⑤急停：cancel 后 1 个动作内停止，status=cancelled 不再调用后续角色', async () => {
    const controller = new AbortController();
    const clients = scriptedClients({
      plans: [subtask()],
      verdicts: [verdict('approve')],
    });
    // planner 返回后、executor 执行前 abort：executor 应感知 abort 抛出
    (clients.executor as { run: () => Promise<never> }).run = async () => {
      controller.abort();
      throw new Error('aborted');
    };
    const repo = createAgentRunRepository(db);
    const events = await collect(
      createAgentRunner({ repo, clients }).run({ ...startInput, signal: controller.signal }),
    );

    const run = repo.list()[0]!;
    expect(run.status).toBe('cancelled');
    expect(run.errorCode).toBe('AGENT_CANCELLED');
    expect(clients.reviewCalls).toBe(0);
    expect(names(events)).toContain('done');
    expect(names(events)).not.toContain('agent_review');
  });

  it('执行器硬错误：终态 failed + error 帧', async () => {
    const clients = scriptedClients({
      plans: [subtask()],
      verdicts: [verdict('approve')],
      execFails: 99,
    });
    const repo = createAgentRunRepository(db);
    const events = await collect(createAgentRunner({ repo, clients }).run(startInput));
    const run = repo.list()[0]!;
    expect(run.status).toBe('failed');
    expect(names(events)).toContain('error');
    expect(names(events)).toContain('done');
  });
});
