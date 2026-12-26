import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseInstance } from '@wbfm/database';
import { createTaskRunRepository } from '@wbfm/database';
import { resetDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import type { TaskPlanner, TaskPlannerInput } from '../agent/types';
import { createTaskLoopControl, type TaskLoopEvent } from '../agent/control';
import { runTaskLoop } from '../agent/task-loop';
import { createWebCipher } from '../secrets/cipher';
import type { ServiceDeps } from '../services/base/service-deps';
import { createTaskRunnerService } from '../services/task/task-runner-service';
import {
  createRunnerContext,
  makeRuntime,
  mockTool,
} from '../services/task/__tests__/task-runner-fixtures';

describe('v7.37 运行中改口（steer）与控制面', () => {
  let db: DatabaseInstance;
  let run: TaskRunView;

  beforeEach(() => {
    ({ db, run } = createRunnerContext());
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('TaskLoopControl：FIFO 入队/取出、空文本与停止后拒绝', () => {
    const control = createTaskLoopControl();
    expect(control.steer('  ')).toBe(false);
    expect(control.steer('补充一')).toBe(true);
    expect(control.steer('补充二')).toBe(true);
    expect(control.drainSteer()).toEqual(['补充一', '补充二']);
    expect(control.drainSteer()).toEqual([]);
    control.pause();
    expect(control.steer('暂停期间补充')).toBe(true);
    expect(control.drainSteer()).toEqual(['暂停期间补充']);
    control.stop();
    expect(control.steer('停止后补充')).toBe(false);
  });

  it('steer 在下一步观察注入并推进证据边界（只统计改口后的成功动作）', async () => {
    const deps: ServiceDeps = { db, cipher: createWebCipher() };
    const seen: TaskPlannerInput[] = [];
    let stage = 0;
    const planner: TaskPlanner = {
      decide: async (input) => {
        seen.push(input);
        stage += 1;
        if (stage === 1) return { action: 'tool', tool: 'noop', reason: '第一步' };
        if (stage === 2) return { action: 'tool', tool: 'noop2', reason: '第二步' };
        return { action: 'done', reason: '完成', message: 'done' };
      },
    };
    const holder: { svc: ReturnType<typeof createTaskRunnerService> | null } = { svc: null };
    const noop = mockTool('noop', 'write', async () => {
      expect(holder.svc!.steer(run.id, '把结果保存到桌面')).toBe(true);
      return { ok: true, output: 'step1', summary: 'step1' };
    });
    const noop2 = mockTool('noop2', 'write', async () => ({ ok: true, output: 'step2', summary: 'step2' }));
    const svc = createTaskRunnerService(deps, makeRuntime({ noop, noop2 }));
    holder.svc = svc;
    const iter = svc.start({
      run,
      planner,
      allowedTools: ['noop', 'noop2'],
      visionCapable: false,
      observeMode: 'tool',
    });
    for await (const _event of iter) {
      // drain
    }
    await svc.awaitCompletion(run.id);

    expect(seen).toHaveLength(3);
    expect(seen[0]!.observation?.summary ?? '').not.toContain('用户最新补充要求');
    expect(seen[1]!.observation?.summary ?? '').toContain('用户最新补充要求');
    expect(seen[1]!.observation?.summary ?? '').toContain('把结果保存到桌面');
    expect(seen[2]!.observation?.summary ?? '').not.toContain('用户最新补充要求');

    const repo = createTaskRunRepository(db);
    const finalStep = repo.listSteps(run.id).find((step) => step.kind === 'final');
    expect(finalStep).toBeTruthy();
    const parsed = JSON.parse(finalStep!.resultJson) as {
      evidenceSummary?: { boundaryStepIndex: number; successfulActionCount: number; successfulTools: string[] };
    };
    expect(parsed.evidenceSummary).toMatchObject({
      boundaryStepIndex: 2,
      successfulActionCount: 1,
      successfulTools: ['noop2'],
    });
  });

  it('暂停期间入队的 steer 在恢复后的下一步观察生效', async () => {
    const deps: ServiceDeps = { db, cipher: createWebCipher() };
    const control = createTaskLoopControl();
    const seen: TaskPlannerInput[] = [];
    let stage = 0;
    const planner: TaskPlanner = {
      decide: async (input) => {
        seen.push(input);
        stage += 1;
        if (stage === 1) return { action: 'tool', tool: 'blocker', reason: '阻塞一步' };
        return { action: 'done', reason: '完成', message: 'done' };
      },
    };
    const blocker = mockTool('blocker', 'write', async () => {
      control.pause();
      expect(control.steer('暂停期间的补充')).toBe(true);
      control.resume();
      return { ok: true, output: 'ok', summary: 'ok' };
    });
    const gen = runTaskLoop({
      deps,
      runtime: makeRuntime({ blocker }),
      planner,
      run,
      allowedTools: ['blocker'],
      visionCapable: false,
      observeMode: 'tool',
      control,
    });
    const events: TaskLoopEvent[] = [];
    for await (const event of gen) events.push(event);
    expect(seen[1]!.observation?.summary ?? '').toContain('暂停期间的补充');
    expect(events.some((event) => event.event === 'task')).toBe(true);
  });

  it('TaskRunnerService：listActiveRuns 返回活跃快照，steer 非活跃返回 false', async () => {
    const deps: ServiceDeps = { db, cipher: createWebCipher() };
    const svc = createTaskRunnerService(deps, makeRuntime({}));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const planner: TaskPlanner = {
      decide: async () => {
        await gate;
        return { action: 'done', reason: '完成', message: 'done' };
      },
    };
    const iter = svc.start({ run, planner, allowedTools: [], visionCapable: false, observeMode: 'tool' });
    expect(svc.listActiveRuns().map((item) => item.id)).toEqual([run.id]);
    expect(svc.listActiveRuns()[0]!.assistantId).toBe('a1');
    expect(svc.steer('missing-run', '补充')).toBe(false);
    expect(svc.steer(run.id, '运行中补充')).toBe(true);
    release();
    for await (const _event of iter) {
      // drain
    }
    await svc.awaitCompletion(run.id);
    expect(svc.listActiveRuns()).toEqual([]);
    expect(svc.steer(run.id, '结束后补充')).toBe(false);
  });
});
