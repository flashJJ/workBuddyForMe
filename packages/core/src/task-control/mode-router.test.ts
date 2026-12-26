import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import type { AuditAppendInput, AuditService } from '../governance/audit';
import { createWebCipher } from '../secrets/cipher';
import type { ServiceDeps, TaskRunnerPort } from '../services/base/service-deps';
import { createRunnerContext } from '../services/task/__tests__/task-runner-fixtures';
import { createTaskControlRouter } from './router';
import { parseTaskControlIntent } from './intent';

function run(patch: Partial<TaskRunView> = {}): TaskRunView {
  return {
    id: 'run-1',
    conversationId: 'c1',
    assistantId: 'a1',
    goal: '整理桌面文档',
    status: 'running',
    stepCount: 1,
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
    stop: (runId) => {
      calls.push(`stop:${runId}`);
      return state.delete(runId);
    },
    pause: (runId) => {
      calls.push(`pause:${runId}`);
      const current = state.get(runId);
      if (!current) return false;
      state.set(runId, { ...current, status: 'paused' });
      return true;
    },
    resume: (runId) => {
      calls.push(`resume:${runId}`);
      const current = state.get(runId);
      if (!current) return false;
      state.set(runId, { ...current, status: 'running' });
      return true;
    },
    steer: (runId) => state.has(runId),
    listActiveRuns: () => [...state.values()],
    isActive: (runId) => state.has(runId),
    activeRunIds: () => [...state.keys()],
  };
  return { port, calls, state };
}

describe('v7.39 任务控制意图 mode（候选 30）', () => {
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

  function makeRouter(runs: TaskRunView[]) {
    const runner = createFakeRunner(runs);
    const audit = {
      safeAppend: (input: AuditAppendInput) => {
        auditEntries.push(input);
        return null;
      },
    } as unknown as AuditService;
    const deps: ServiceDeps = { db, cipher: createWebCipher(), audit };
    const router = createTaskControlRouter({ deps, taskRunner: runner.port });
    return { router, runner };
  }

  const ctx = { conversationId: 'c1', assistantId: 'a1' };

  it('意图解析：中英三模式切换与请求接管命中；普通文本与写作模式不误伤', () => {
    expect(parseTaskControlIntent('切到陪伴模式')).toMatchObject({ action: 'mode', mode: 'companion' });
    expect(parseTaskControlIntent('切换到托管')).toMatchObject({ action: 'mode', mode: 'background' });
    expect(parseTaskControlIntent('进入接管模式')).toMatchObject({ action: 'mode', mode: 'control' });
    expect(parseTaskControlIntent('陪伴模式')).toMatchObject({ action: 'mode', mode: 'companion' });
    expect(parseTaskControlIntent('switch to control mode')).toMatchObject({ action: 'mode', mode: 'control' });
    expect(parseTaskControlIntent('请求接管')).toMatchObject({
      action: 'mode',
      mode: 'control',
      requestOnly: true,
    });
    expect(parseTaskControlIntent('request control')).toMatchObject({ action: 'mode', requestOnly: true });
    expect(parseTaskControlIntent('切换到写作模式')).toBeNull();
    expect(parseTaskControlIntent('陪伴我一下')).toBeNull();
    // 既有五动作不回归
    expect(parseTaskControlIntent('暂停一下这个任务')).toMatchObject({ action: 'pause' });
    expect(parseTaskControlIntent('继续推进')).toMatchObject({ action: 'resume' });
  });

  it('切到陪伴：暂停活跃任务并写 mode 审计；切到接管只恢复最早一项', () => {
    const { router, runner } = makeRouter([
      run({ id: 'r1', createdAt: '2026-12-26T09:58:00.000Z' }),
      run({ id: 'r2', createdAt: '2026-12-26T09:59:00.000Z' }),
    ]);
    const toCompanion = router.handle({ ...ctx, text: '切到陪伴模式', channel: 'voice' });
    expect(toCompanion).toMatchObject({ handled: true, action: 'mode', mode: 'companion', result: 'executed' });
    expect(toCompanion.reply).toContain('已切换到「陪伴模式」');
    expect(runner.calls).toEqual(['pause:r1', 'pause:r2']);
    expect(auditEntries.at(-1)).toMatchObject({
      kind: 'task_control_intent',
      actor: 'user',
      decision: 'allow',
    });
    expect(auditEntries.at(-1)!.outcome).toBe('action:mode;channel:voice;result:executed;explicitness:explicit');

    const back = router.handle({ ...ctx, text: '切到接管模式', channel: 'chat' });
    expect(back.reply).toContain('已恢复最早被让出的任务');
    expect(runner.calls).toEqual(['pause:r1', 'pause:r2', 'resume:r1']);
    expect(runner.state.get('r1')!.status).toBe('running');
    expect(runner.state.get('r2')!.status).toBe('paused');
    expect(back.reply).toContain('其余 1 个任务保持暂停');

    const again = router.handle({ ...ctx, text: '进入接管模式' });
    expect(again.reply).toContain('当前已经是「接管模式」');
    expect(runner.calls).toHaveLength(3);
  });

  it('请求接管只记录不切模式；无活跃任务也能提出请求；接管后优先恢复该任务', () => {
    const { router, runner } = makeRouter([
      run({ id: 'r1', createdAt: '2026-12-26T09:58:00.000Z' }),
      run({ id: 'r2', createdAt: '2026-12-26T09:59:00.000Z' }),
    ]);
    const requested = router.handle({ ...ctx, text: '请求接管' });
    expect(requested).toMatchObject({ handled: true, action: 'mode', mode: 'background', result: 'executed' });
    expect(requested.reply).toContain('仅记录请求');
    expect(runner.calls).toEqual([]);

    // 无 owned 活跃任务时也可记录（仅提议，不动作）
    const empty = makeRouter([]);
    expect(empty.router.handle({ ...ctx, text: '请求接管' }).result).toBe('executed');

    // 切到陪伴让出，再切回接管：显式接管请求本身不带 runId 时仍按最早一项恢复
    router.handle({ ...ctx, text: '切到陪伴模式' });
    const taken = router.handle({ ...ctx, text: '切到接管模式' });
    expect(taken.mode).toBe('control');
    expect(runner.calls).toEqual(['pause:r1', 'pause:r2', 'resume:r1']);
    // 已经是接管模式后请求接管返回失败 + 解释（审计 decision=deny）
    const denied = router.handle({ ...ctx, text: '请求接管' });
    expect(denied.result).toBe('failed');
    expect(denied.reply).toContain('当前已经是「接管模式」');
    expect(auditEntries.at(-1)!.decision).toBe('deny');
  });
});
