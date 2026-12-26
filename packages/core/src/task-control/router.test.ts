import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseInstance } from '@wbfm/database';
import { createTaskRunRepository } from '@wbfm/database';
import { resetDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import type { AuditAppendInput, AuditService } from '../governance/audit';
import { createWebCipher } from '../secrets/cipher';
import type { ServiceDeps, TaskRunnerPort } from '../services/base/service-deps';
import { createRunnerContext } from '../services/task/__tests__/task-runner-fixtures';
import { createTaskControlRouter } from './router';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');

function run(patch: Partial<TaskRunView> = {}): TaskRunView {
  return {
    id: 'run-1',
    conversationId: 'c1',
    assistantId: 'a1',
    goal: '整理周报并发送',
    status: 'running',
    stepCount: 2,
    failureCount: 0,
    maxSteps: 50,
    stopReason: null,
    permissionMode: 'confirm_each',
    workspacePath: null,
    originScheduledTaskId: null,
    policyHash: null,
    createdAt: '2026-12-26T09:59:00.000Z',
    updatedAt: '2026-12-26T09:59:50.000Z',
    finishedAt: null,
    ...patch,
  };
}

function createFakeRunner(initial: TaskRunView[]) {
  const state = new Map(initial.map((item) => [item.id, item]));
  const calls: string[] = [];
  const port: TaskRunnerPort = {
    stop(runId, options) {
      calls.push(`stop:${runId}:${options?.source ?? ''}`);
      const current = state.get(runId);
      if (!current) return false;
      state.set(runId, { ...current, status: 'stopped' });
      return true;
    },
    pause(runId) {
      calls.push(`pause:${runId}`);
      const current = state.get(runId);
      if (!current) return false;
      state.set(runId, { ...current, status: 'paused' });
      return true;
    },
    resume(runId) {
      calls.push(`resume:${runId}`);
      const current = state.get(runId);
      if (!current) return false;
      state.set(runId, { ...current, status: 'running' });
      return true;
    },
    steer(runId, text) {
      calls.push(`steer:${runId}:${text}`);
      return state.has(runId);
    },
    listActiveRuns: () => [...state.values()],
    isActive: (runId) => state.has(runId),
    activeRunIds: () => [...state.keys()],
  };
  return { port, calls, state };
}

describe('v7.37 统一任务控制意图路由', () => {
  let db: DatabaseInstance;
  let auditEntries: AuditAppendInput[];

  beforeEach(() => {
    ({ db } = createRunnerContext());
    auditEntries = [];
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function makeRouter(runs: TaskRunView[], nowRef?: { value: number }) {
    const runner = createFakeRunner(runs);
    const audit = {
      safeAppend: (input: AuditAppendInput) => {
        auditEntries.push(input);
        return null;
      },
    } as unknown as AuditService;
    const deps: ServiceDeps = { db, cipher: createWebCipher(), audit };
    const router = createTaskControlRouter({
      deps,
      taskRunner: runner.port,
      ...(nowRef ? { now: () => nowRef.value } : { now: () => NOW }),
    });
    return { router, runner };
  }

  const ctx = { conversationId: 'c1', assistantId: 'a1' };

  it('显式暂停命中 owned 运行并写脱敏审计（不落原文）', () => {
    const { router, runner } = makeRouter([run()]);
    const outcome = router.handle({ ...ctx, text: '暂停一下这个任务', channel: 'voice' });
    expect(outcome).toMatchObject({ handled: true, action: 'pause', result: 'executed', targetRunId: 'run-1' });
    expect(outcome.reply).toContain('已暂停任务「整理周报并发送」');
    expect(runner.calls).toEqual(['pause:run-1']);
    expect(auditEntries).toHaveLength(1);
    expect(auditEntries[0]).toMatchObject({
      kind: 'task_control_intent',
      actor: 'user',
      runId: 'run-1',
      conversationId: 'c1',
      decision: 'allow',
    });
    expect(auditEntries[0]!.outcome).toBe('action:pause;channel:voice;result:executed;explicitness:explicit');
    expect(JSON.stringify(auditEntries[0])).not.toContain('暂停一下这个任务');
  });

  it('上下文短句依赖 owned 活跃：无活跃回落模型；有暂停中任务可继续', () => {
    const none = makeRouter([]);
    expect(none.router.handle({ ...ctx, text: '继续' }).handled).toBe(false);
    expect(none.router.handle({ ...ctx, text: '暂停' }).handled).toBe(false);
    expect(none.runner.calls).toEqual([]);

    const paused = makeRouter([run({ status: 'paused' })]);
    const resumed = paused.router.handle({ ...ctx, text: '继续推进' });
    expect(resumed).toMatchObject({ handled: true, action: 'resume', result: 'executed' });
    expect(paused.runner.calls).toEqual(['resume:run-1']);
    expect(resumed.reply).toContain('已继续任务');
  });

  it('无活跃任务：明确提到任务的命令返回可读解释且不误操作', () => {
    const { router, runner } = makeRouter([run({ status: 'completed' })]);
    const outcome = router.handle({ ...ctx, text: '暂停一下这个任务' });
    expect(outcome).toMatchObject({ handled: true, action: 'pause', result: 'no_active' });
    expect(outcome.reply).toBe('当前没有进行中的任务。');
    expect(runner.calls).toEqual([]);
    expect(auditEntries[0]).toMatchObject({ decision: 'deny', reasonCode: 'TASK_CONTROL_NO_ACTIVE' });
  });

  it('跨归属：B 角色不能控制 A 的任务，只看到其他角色活跃计数；切回 A 可控制', () => {
    const { router, runner } = makeRouter([run({ id: 'a-run', assistantId: 'a1', conversationId: 'c1' })]);
    const fromB = router.handle({ conversationId: 'c9', assistantId: 'a2', text: '暂停一下这个任务' });
    expect(fromB).toMatchObject({ handled: true, result: 'no_active' });
    expect(fromB.reply).toContain('其他角色有 1 个任务正在运行');
    expect(fromB.reply).not.toContain('整理周报');
    expect(runner.calls).toEqual([]);
    // B 的上下文短句不拦截
    expect(router.handle({ conversationId: 'c9', assistantId: 'a2', text: '继续' }).handled).toBe(false);
    // 切回 A：可暂停
    const fromA = router.handle({ ...ctx, text: '暂停' });
    expect(fromA).toMatchObject({ handled: true, action: 'pause', result: 'executed' });
    expect(runner.calls).toEqual(['pause:a-run']);
  });

  it('多候选澄清：两个活跃运行不默认全停/全控', () => {
    const { router, runner } = makeRouter([run({ id: 'r1', goal: '任务一' }), run({ id: 'r2', goal: '任务二' })]);
    const outcome = router.handle({ ...ctx, text: '取消任务' });
    expect(outcome).toMatchObject({ handled: true, action: 'cancel', result: 'clarify', targetRunId: null });
    expect(outcome.reply).toContain('当前有多个进行中的任务');
    expect(outcome.reply).toContain('任务一');
    expect(outcome.reply).toContain('任务二');
    expect(runner.calls).toEqual([]);
  });

  it('歧义取消需二次确认：确认前不 stop，其他消息清除待确认', () => {
    const { router, runner } = makeRouter([run()]);
    const ask = router.handle({ ...ctx, text: '别做了' });
    expect(ask).toMatchObject({ handled: true, action: 'cancel', result: 'needs_confirm' });
    expect(ask.reply).toContain('回复「确认终止」执行');
    expect(runner.calls).toEqual([]);
    expect(auditEntries[0]).toMatchObject({ decision: 'ask', reasonCode: 'TASK_CONTROL_CONFIRM_REQUIRED' });

    // 非确认消息清除待确认，改执行暂停
    const pause = router.handle({ ...ctx, text: '暂停' });
    expect(pause).toMatchObject({ action: 'pause', result: 'executed' });
    expect(runner.calls).toEqual(['pause:run-1']);
    // 此时再发确认短语不再触发 stop（回落正常对话）
    expect(router.handle({ ...ctx, text: '确认终止' }).handled).toBe(false);
  });

  it('确认终止执行 stop 且只生效一次', () => {
    const { router, runner } = makeRouter([run()]);
    router.handle({ ...ctx, text: '别做了' });
    const confirmed = router.handle({ ...ctx, text: '确认终止' });
    expect(confirmed).toMatchObject({ handled: true, action: 'cancel', result: 'executed', targetRunId: 'run-1' });
    expect(confirmed.reply).toContain('已停止任务');
    expect(runner.calls).toEqual(['stop:run-1:user']);
  });

  it('requestId 幂等：重复请求只生效一次；不同动作使旧缓存失效', () => {
    const nowRef = { value: NOW };
    const { router, runner } = makeRouter([run()], nowRef);
    const first = router.handle({ ...ctx, text: '暂停', requestId: 'req-1' });
    const second = router.handle({ ...ctx, text: '暂停', requestId: 'req-1' });
    expect(first.result).toBe('executed');
    expect(second).toMatchObject({ handled: true, action: 'pause', result: 'duplicate' });
    expect(second.reply).toBe(first.reply);
    expect(runner.calls).toEqual(['pause:run-1']);

    // pause → resume → pause 不因旧缓存误判
    const resumed = router.handle({ ...ctx, text: '继续' });
    expect(resumed).toMatchObject({ action: 'resume', result: 'executed' });
    const pausedAgain = router.handle({ ...ctx, text: '暂停' });
    expect(pausedAgain).toMatchObject({ action: 'pause', result: 'executed' });
    expect(runner.calls).toEqual(['pause:run-1', 'resume:run-1', 'pause:run-1']);
  });

  it('改口 revise：优先 steer 到活跃运行并回固定话术', () => {
    const { router, runner } = makeRouter([run()]);
    const outcome = router.handle({ ...ctx, text: '改一下要求：把结果保存到桌面' });
    expect(outcome).toMatchObject({ handled: true, action: 'revise', result: 'executed', targetRunId: 'run-1' });
    expect(outcome.reply).toContain('已把你的补充要求转达给任务');
    expect(runner.calls).toEqual(['steer:run-1:把结果保存到桌面']);
  });

  it('status 与进度摘要同源：返回状态/步骤/最近结果；无活跃返回解释', () => {
    const repo = createTaskRunRepository(db);
    repo.createRun({ id: 'run-1', conversationId: 'c1', assistantId: 'a1', goal: '整理周报并发送', maxSteps: 50 });
    const step = repo.addStep({ runId: 'run-1', stepIndex: 1, kind: 'action', toolName: 'write_file', reason: '保存' });
    repo.finishStep(step.id, { status: 'completed', resultJson: JSON.stringify({ summary: '已保存到桌面周报.md' }) });
    const { router } = makeRouter([run()]);
    const status = router.handle({ ...ctx, text: '现在到哪一步了' });
    expect(status).toMatchObject({ handled: true, action: 'status', result: 'executed' });
    expect(status.reply).toContain('当前有 1 个进行中的任务');
    expect(status.reply).toContain('运行中');
    expect(status.reply).toContain('步骤 2/50');
    expect(status.reply).toContain('最近：已保存到桌面周报.md');

    const { router: empty } = makeRouter([run({ status: 'completed' })]);
    const none = empty.handle({ ...ctx, text: '刚才那个任务怎么样了' });
    expect(none).toMatchObject({ handled: true, action: 'status', result: 'no_active' });
    expect(none.reply).toBe('当前没有进行中的任务。');
  });
});
