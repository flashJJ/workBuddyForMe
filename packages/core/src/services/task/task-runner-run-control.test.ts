import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../secrets/cipher';
import { DesktopRunControlRegistry } from '../action-tickets/index';
import { createTaskGrantRegistry } from './task-grants';
import type { ServiceDeps } from '../base/deps';
import type { PetToolBridge, Tool } from '../../tools/types';
import type { ToolRuntime } from '../../tools/tool-runtime';
import type { TaskPlanner } from '../../agent/types';
import type { TaskLoopEvent } from '../../agent/control';
import { createTaskRunnerService } from './task-runner-service';

function makeRuntime(tools: Record<string, Tool>): ToolRuntime {
  return {
    resolveTool: (name: string) =>
      tools[name] ? { tool: tools[name], source: 'builtin' } : null,
  } as unknown as ToolRuntime;
}

async function drain(events: AsyncIterableIterator<TaskLoopEvent>): Promise<TaskLoopEvent[]> {
  const list: TaskLoopEvent[] = [];
  for await (const event of events) list.push(event);
  return list;
}

describe('v7.10 Task 5：TaskRunnerService 停播代际与旧清理隔离', () => {
  let db: DatabaseInstance;
  let run: TaskRunView;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-runner-ctrl-')));
    db = createDatabase();
    const ts = '2026-12-19T00:00:00.000Z';
    db.prepare(
      `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`,
    ).run(ts, ts);
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`,
    ).run(ts, ts);
    run = createTaskRunRepository(db).createRun({
      conversationId: 'c1', assistantId: 'a1', goal: '停播代际', maxSteps: 5,
    });
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function makeService(
    cancelRunTickets?: (runId: string, runGeneration?: number) => void,
    stopPerformance?: (input: { runId?: string; runGeneration?: number; reason: string }) => void,
  ) {
    const runControl = new DesktopRunControlRegistry();
    const petStop = vi.fn(async () => undefined);
    const deps: ServiceDeps = {
      db,
      cipher: createWebCipher(),
      taskGrants: createTaskGrantRegistry(),
      pet: { stop: petStop } as unknown as PetToolBridge,
      ...(cancelRunTickets ? { cancelRunTickets } : {}),
    };
    const service = createTaskRunnerService(
      deps,
      makeRuntime({}),
      undefined,
      { runControl, ...(stopPerformance ? { stopPerformance } : {}) },
    );
    return { service, runControl, petStop };
  }

  it('start 登记代际；stop 同步推进 stopEpoch、按 runGeneration 清理未用票，旧 finally 不触碰新代际', async () => {
    const cancelRunTickets = vi.fn();
    const stopPerformance = vi.fn();
    const { service, runControl, petStop } = makeService(cancelRunTickets, stopPerformance);
    const planner: TaskPlanner = {
      decide: (_input, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () =>
            resolve({ action: 'done', reason: 'aborted', message: 'aborted' }),
          );
        }),
    };
    const events = service.start({ run, planner, allowedTools: [], visionCapable: false });
    const draining = drain(events);
    expect(runControl.get(run.id)).toMatchObject({
      runGeneration: 1, stopEpoch: 1, stopped: false,
    });

    expect(service.stop(run.id)).toBe(true);
    // stop 同步推进 stopEpoch 并取消该代际未用票（不等 run loop 收尾）；同时停止角色移动
    expect(runControl.get(run.id)).toMatchObject({ stopped: true, stopEpoch: 2 });
    expect(cancelRunTickets).toHaveBeenCalledWith(run.id, 1);
    expect(petStop).toHaveBeenCalledTimes(1);
    expect(stopPerformance).toHaveBeenCalledWith({
      runId: run.id, runGeneration: 1, reason: 'run_stopped', source: 'run-cancel',
    });
    expect(runControl.checkTicket({ runId: run.id, runGeneration: 1, stopEpoch: 1 }))
      .toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });

    await draining;
    await service.awaitCompletion(run.id);
    // finish 的 release 仍是同一代际墓碑，不覆盖其他 run/新代际
    expect(runControl.get(run.id)).toMatchObject({ stopped: true, stopEpoch: 2 });
    expect(cancelRunTickets.mock.calls.every((call) => call[1] === 1)).toBe(true);

    // 同 runId 重新登记进入新代际后，旧 generation release 无效
    const next = runControl.beginRun(run.id);
    expect(next).toMatchObject({ runGeneration: 2, stopped: false });
    expect(runControl.releaseRun(run.id, 1)).toBe(false);
    expect(runControl.get(run.id)).toMatchObject({ runGeneration: 2, stopped: false });
  });

  it('单任务 stop 支持来源透传（用户停止 user），默认仍 run-cancel', async () => {
    const stopPerformance = vi.fn();
    const { service, runControl } = makeService(undefined, stopPerformance);
    const sources: string[] = [];
    runControl.registerStopListener((event) => sources.push(event.source));
    const planner: TaskPlanner = {
      decide: (_input, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () =>
            resolve({ action: 'done', reason: 'aborted', message: 'aborted' }),
          );
        }),
    };
    const draining = drain(service.start({ run, planner, allowedTools: [], visionCapable: false }));
    expect(service.stop(run.id, { source: 'user' })).toBe(true);
    expect(sources).toEqual(['user']);
    expect(stopPerformance).toHaveBeenCalledWith({
      runId: run.id, runGeneration: 1, reason: 'run_stopped', source: 'user',
    });
    await draining;
    await service.awaitCompletion(run.id);
  });

  it('stopAll 对所有活跃 run 推进同一 stopEpoch 并逐个取消票据', async () => {
    const cancelRunTickets = vi.fn();
    const order: string[] = [];
    const stopPerformance = vi.fn(() => { order.push('perf'); });
    const { service, runControl, petStop } = makeService(cancelRunTickets, stopPerformance);
    runControl.registerStopListener((event) => order.push(`stop:${event.source}:${event.stopEpoch}`));
    const makeRun = (goal: string) =>
      createTaskRunRepository(db).createRun({
        conversationId: 'c1', assistantId: 'a1', goal, maxSteps: 5,
      });
    const run2 = makeRun('第二个任务');
    const hanging: TaskPlanner = {
      decide: (_input, signal) =>
        new Promise((resolve) => {
          signal?.addEventListener('abort', () =>
            resolve({ action: 'done', reason: 'aborted', message: 'aborted' }),
          );
        }),
    };
    const a = drain(service.start({ run, planner: hanging, allowedTools: [], visionCapable: false }));
    const b = drain(service.start({ run: run2, planner: hanging, allowedTools: [], visionCapable: false }));

    expect(service.stopAll()).toBe(2);
    for (const id of [run.id, run2.id]) {
      expect(runControl.get(id)).toMatchObject({ stopped: true, stopEpoch: 2, runGeneration: 1 });
      expect(runControl.checkTicket({ runId: id, runGeneration: 1, stopEpoch: 1 }))
        .toEqual({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    }
    expect(cancelRunTickets).toHaveBeenCalledTimes(2);
    expect(petStop).toHaveBeenCalledTimes(1);
    expect(stopPerformance).toHaveBeenCalledWith({ reason: 'stop_all', source: 'emergency-stop' });
    // stopAll 先推进 runControl.stopEpoch（来源 emergency-stop），再触发演出停止钩子
    expect(order.slice(0, 2)).toEqual(['stop:emergency-stop:2', 'stop:emergency-stop:2']);
    expect(order[2]).toBe('perf');
    await Promise.all([a, b]);
    await Promise.all([service.awaitCompletion(run.id), service.awaitCompletion(run2.id)]);
    expect(service.activeRunIds()).toEqual([]);
  });
});
