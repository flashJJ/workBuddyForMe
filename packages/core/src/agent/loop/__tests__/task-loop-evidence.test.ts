import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../secrets/cipher';
import type { ServiceDeps } from '../../../services/base/deps';
import { runTaskLoop } from '../../task-loop';
import { collect, makeRuntime, mockTool, okObserve, sequencePlanner } from '../../task-loop.helpers';

function parseFinalJson(database: DatabaseInstance, run: TaskRunView): Record<string, unknown> {
  const steps = createTaskRunRepository(database).listSteps(run.id);
  const final = [...steps].reverse().find((step) => step.kind === 'final');
  return JSON.parse(final?.resultJson ?? '{}') as Record<string, unknown>;
}

describe('任务循环证据式完成判定（v7.36）', () => {
  let db: DatabaseInstance;
  let run: TaskRunView;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task-evidence-')));
    db = createDatabase();
    const ts = '2026-12-26T00:00:00.000Z';
    db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
    db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function setup(maxSteps = 20): ServiceDeps {
    run = createTaskRunRepository(db).createRun({ conversationId: 'c1', assistantId: 'a1', goal: '测试证据', maxSteps });
    return { db, cipher: createWebCipher() };
  }

  function runtimeWithOptions() {
    let windowOk = true;
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      window_list: mockTool('window_list', 'read', () => Promise.resolve({ ok: windowOk, output: '', summary: windowOk ? 'ok' : 'bad' })),
      mouse_click: mockTool('mouse_click', 'danger', () => Promise.resolve({ ok: true, output: '', summary: 'ok' })),
    });
    return { runtime, failWindow: () => { windowOk = false; } };
  }

  it('执行类无成功动作：done 降级为 stopped/answered，final 步仍 completed', async () => {
    const deps = setup();
    const { runtime } = runtimeWithOptions();
    const planner = sequencePlanner([{ action: 'done', reason: '只回复', message: '我没有操作' }]);

    const { final } = await collect(
      runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list', 'mouse_click'], visionCapable: false }),
    );

    expect(final.status).toBe('stopped');
    expect(final.stopReason).toBe('answered');
    const steps = createTaskRunRepository(db).listSteps(run.id);
    expect(steps.at(-1)?.kind).toBe('final');
    expect(steps.at(-1)?.status).toBe('completed');
    const result = parseFinalJson(db, run);
    expect(result.outcomeKind).toBe('answered');
    expect(result.taskKind).toBe('execution');
    expect((result.evidenceSummary as { successfulActionCount: number }).successfulActionCount).toBe(0);
  });

  it('执行类有成功动作：保持 completed/executed 并记录证据', async () => {
    const deps = setup();
    const { runtime } = runtimeWithOptions();
    const planner = sequencePlanner([
      { action: 'tool', tool: 'window_list', reason: '先看窗口' },
      { action: 'done', reason: '目标达成', message: '完成' },
    ]);

    const { final } = await collect(
      runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list', 'mouse_click'], visionCapable: false }),
    );

    expect(final.status).toBe('completed');
    expect(final.stopReason).toBe('completed');
    const result = parseFinalJson(db, run);
    expect(result.outcomeKind).toBe('executed');
    expect((result.evidenceSummary as { successfulTools: string[] }).successfulTools).toEqual(['window_list']);
  });

  it('失败动作不算证据：仍降级 answered', async () => {
    const deps = setup();
    const { runtime, failWindow } = runtimeWithOptions();
    failWindow();
    const planner = sequencePlanner([
      { action: 'tool', tool: 'window_list', reason: '尝试' },
      { action: 'done', reason: '无法操作', message: '未执行成功' },
    ]);

    const { final } = await collect(
      runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list', 'mouse_click'], visionCapable: false }),
    );

    expect(final.status).toBe('stopped');
    expect(final.stopReason).toBe('answered');
    const result = parseFinalJson(db, run);
    expect(result.outcomeKind).toBe('answered');
    expect((result.evidenceSummary as { successfulActionCount: number }).successfulActionCount).toBe(0);
  });

  it('纯问答显式 taskKind=qa：无工具仍 completed', async () => {
    const deps = setup();
    const { runtime } = runtimeWithOptions();
    const planner = sequencePlanner([{ action: 'done', reason: '直接回答', message: '答案' }]);

    const { final } = await collect(
      runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list', 'mouse_click'], visionCapable: false, taskKind: 'qa' }),
    );

    expect(final.status).toBe('completed');
    expect(final.stopReason).toBe('completed');
    const result = parseFinalJson(db, run);
    expect(result.outcomeKind).toBe('qa');
    expect(result.taskKind).toBe('qa');
  });

  it('只读工具白名单 + tool 观察模式：缺省推导为 qa', async () => {
    const deps = setup();
    const { runtime } = runtimeWithOptions();
    const planner = sequencePlanner([{ action: 'done', reason: '知识回答', message: '检索后回答' }]);

    const { final } = await collect(
      runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list'], visionCapable: false, observeMode: 'tool' }),
    );

    expect(final.status).toBe('completed');
    expect(parseFinalJson(db, run).outcomeKind).toBe('qa');
  });

  it('证据边界：边界前的成功动作不计入，边界后的计入', async () => {
    const deps = setup();
    const { runtime } = runtimeWithOptions();
    const planner = sequencePlanner([
      { action: 'tool', tool: 'window_list', reason: '先看' },
      { action: 'done', reason: '收尾', message: '完成' },
    ]);

    const skipped = await collect(
      runTaskLoop({
        deps,
        runtime,
        planner: sequencePlanner([
          { action: 'tool', tool: 'window_list', reason: '边界前' },
          { action: 'done', reason: '收尾', message: '完成' },
        ]),
        run,
        allowedTools: ['window_list', 'mouse_click'],
        visionCapable: false,
        taskKind: 'execution',
        evidenceBoundaryStepIndex: 2,
      }),
    );
    expect(skipped.final.status).toBe('stopped');
    expect(skipped.final.stopReason).toBe('answered');

    const deps2 = setup();
    const counted = await collect(
      runTaskLoop({
        deps: deps2,
        runtime,
        planner,
        run,
        allowedTools: ['window_list', 'mouse_click'],
        visionCapable: false,
        taskKind: 'execution',
        evidenceBoundaryStepIndex: 1,
      }),
    );
    expect(counted.final.status).toBe('completed');
    expect(parseFinalJson(db, run).outcomeKind).toBe('executed');
  });

  it('未知任务类型无证据：保守不降级，仍记录证据摘要', async () => {
    const deps = setup();
    const { runtime } = runtimeWithOptions();
    const planner = sequencePlanner([{ action: 'done', reason: '收尾', message: '回复' }]);

    const { final } = await collect(
      runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list'], visionCapable: false }),
    );

    expect(final.status).toBe('completed');
    const result = parseFinalJson(db, run);
    expect(result.taskKind).toBe('unknown');
    expect(result.outcomeKind).toBeUndefined();
    expect((result.evidenceSummary as { hasActionEvidence: boolean }).hasActionEvidence).toBe(false);
  });
});
