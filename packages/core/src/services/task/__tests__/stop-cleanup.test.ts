import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../secrets/cipher';
import { createTaskLoopControl, type TaskLoopEvent } from '../../../agent/control';
import { createTaskGrantRegistry } from '../task-grants';
import type { ServiceDeps } from '../../base/deps';
import type { Tool } from '../../../tools/types';
import type { TaskPlanner } from '../../../agent/types';
import { createTaskRunnerService } from '../task-runner-service';
import { createRunnerContext, makeRuntime, mockTool, okObserve } from './task-runner-fixtures';

describe('v7.39 按所有权停止清理（候选 32）', () => {
  let db: DatabaseInstance;
  let run: TaskRunView;

  beforeEach(() => {
    ({ db, run } = createRunnerContext());
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function makeService(tools: Record<string, Tool>): ReturnType<typeof createTaskRunnerService> {
    const deps: ServiceDeps = { db, cipher: createWebCipher(), taskGrants: createTaskGrantRegistry() };
    return createTaskRunnerService(deps, makeRuntime(tools));
  }

  async function drain(events: AsyncIterableIterator<TaskLoopEvent>): Promise<TaskLoopEvent[]> {
    const list: TaskLoopEvent[] = [];
    for await (const event of events) list.push(event);
    return list;
  }

  it('TaskLoopControl.stop() 清空本 run 的 steer 队列，停止后不再接受改口', () => {
    const control = createTaskLoopControl();
    expect(control.steer('补充一')).toBe(true);
    expect(control.steer('补充二')).toBe(true);
    control.stop();
    expect(control.state).toBe('stopped');
    expect(control.drainSteer()).toEqual([]);
    expect(control.steer('停止后的补充')).toBe(false);
    expect(control.drainSteer()).toEqual([]);
  });

  it('stop 只影响目标任务；停止后 pause/resume/steer 返回 false；运行中 resume 不再假成功', async () => {
    const svc = makeService({ screen_snapshot: mockTool('screen_snapshot', 'read', okObserve) });
    const run2 = createTaskRunRepository(db).createRun({
      conversationId: 'c1',
      assistantId: 'a1',
      goal: '任务2',
      maxSteps: 5,
    });
    const planner: TaskPlanner = {
      decide: (_input, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }),
    };
    const g1 = svc.start({ run, planner, allowedTools: [], visionCapable: false });
    const g2 = svc.start({ run: run2, planner, allowedTools: [], visionCapable: false });
    await new Promise((r) => setTimeout(r, 10));

    expect(svc.resume(run.id)).toBe(false);
    expect(svc.steer(run.id, '改口')).toBe(true);
    expect(svc.stop(run.id)).toBe(true);
    // 仅目标 run 进入停止；另一活跃 run 不受影响
    expect(svc.isActive(run.id)).toBe(true);
    expect(svc.isActive(run2.id)).toBe(true);
    expect(svc.pause(run.id)).toBe(false);
    expect(svc.resume(run.id)).toBe(false);
    expect(svc.steer(run.id, '停止后改口')).toBe(false);
    expect(svc.pause(run2.id)).toBe(true);
    expect(svc.pause(run2.id)).toBe(false);
    expect(svc.resume(run2.id)).toBe(true);
    expect(svc.resume(run2.id)).toBe(false);

    svc.stopAll();
    await Promise.all([drain(g1), drain(g2)]);
    await Promise.all([svc.awaitCompletion(run.id), svc.awaitCompletion(run2.id)]);
    expect(svc.activeRunIds()).toHaveLength(0);
  });
});
