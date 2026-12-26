import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../secrets/cipher';
import { createPermissionService } from '../../../services/permission/permission-service';
import { createTaskGrantRegistry } from '../../../services/task/task-grants';
import type { ServiceDeps } from '../../../services/base/deps';
import type { TaskPlanner } from '../../types';
import { runTaskLoop } from '../../task-loop';
import { toModelText } from '../../../i18n/system-text';
import { collect, makeRuntime, mockTool, okObserve, sequencePlanner } from '../../task-loop.helpers';

describe('任务 Agent 循环（v0.7 M3）', () => {
  let db: DatabaseInstance;
  let run: TaskRunView;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-taskloop-')));
    db = createDatabase();
    const ts = '2026-09-30T00:00:00.000Z';
    db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
    db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function setup(maxSteps = 20): ServiceDeps {
    run = createTaskRunRepository(db).createRun({ conversationId: 'c1', assistantId: 'a1', goal: '测试目标', maxSteps });
    return { db, cipher: createWebCipher() };
  }

  const stepsOf = () => createTaskRunRepository(db).listSteps(run.id);

  it('门控拒绝（无 confirmations）：danger 动作记失败步并继续', async () => {
    const deps = { ...setup(), permissions: createPermissionService({ db, cipher: createWebCipher() }) };
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      app_launch: mockTool('app_launch', 'danger', () => Promise.resolve({ ok: true, output: '', summary: '' })),
    });
    const planner = sequencePlanner([{ action: 'tool', tool: 'app_launch', args: { target: 'notepad' }, reason: '启动' }]);

    const { events, final } = await collect(runTaskLoop({ deps, runtime, planner, run, allowedTools: ['app_launch'], visionCapable: false }));

    expect(events.some((e) => e.event === 'tool_confirmation_required')).toBe(true);
    expect(runtime.resolveTool('app_launch')?.tool.run).not.toHaveBeenCalled();
    const denied = stepsOf().find((s) => s.kind === 'action');
    expect(denied?.status).toBe('failed');
    expect(toModelText(denied?.error ?? '')).toBe('用户拒绝授权');
    expect(final.status).toBe('stopped'); // v7.36：无成功动作证据，done 降级 answered
    expect(final.stopReason).toBe('answered');
  });

  it('v7.10 Task 2：旧任务级批量授权对桌面写不生效，仍进入 HITL 并拒绝且零副作用', async () => {
    const base = setup();
    const taskGrants = createTaskGrantRegistry();
    const deps: ServiceDeps = {
      ...base,
      permissions: createPermissionService({ db, cipher: createWebCipher() }),
      taskGrants,
    };
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      app_launch: mockTool('app_launch', 'danger', () => Promise.resolve({ ok: true, output: '已启动', summary: 'ok' })),
    });
    taskGrants.grant('app_launch', run.id);
    const planner = sequencePlanner([{ action: 'tool', tool: 'app_launch', args: { target: 'notepad' }, reason: '启动' }]);

    const { events, final } = await collect(runTaskLoop({ deps, runtime, planner, run, allowedTools: ['app_launch'], visionCapable: false }));

    // TR-2.4/TR-2.6：旧 scope→Set<toolName> 命中也不能跳过桌面写审批
    expect(events.some((e) => e.event === 'tool_confirmation_required')).toBe(true);
    expect(runtime.resolveTool('app_launch')?.tool.run).not.toHaveBeenCalled();
    const denied = stepsOf().find((s) => s.kind === 'action');
    expect(denied?.status).toBe('failed');
    expect(toModelText(denied?.error ?? '')).toContain('用户拒绝授权');
    expect(final.status).toBe('stopped');
    expect(final.stopReason).toBe('answered');
    expect(taskGrants.isGranted('app_launch', run.id)).toBe(false); // 终态清空任务授权
  });

  it('白名单外工具：记失败步并继续（模型可纠错）', async () => {
    const deps = setup();
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      keyboard_type: mockTool('keyboard_type', 'danger', () => Promise.resolve({ ok: true, output: '', summary: '' })),
    });
    const planner = sequencePlanner([{ action: 'tool', tool: 'keyboard_type', reason: '越权' }]);

    const { final } = await collect(runTaskLoop({ deps, runtime, planner, run, allowedTools: ['window_list'], visionCapable: false }));

    const rejected = stepsOf().find((s) => s.kind === 'action');
    expect(rejected?.status).toBe('failed');
    expect(toModelText(rejected?.error ?? '')).toContain('白名单');
    expect(runtime.resolveTool('keyboard_type')?.tool.run).not.toHaveBeenCalled();
    expect(final.status).toBe('stopped');
    expect(final.stopReason).toBe('answered');
  });

  it('决策解析失败：记失败步并计入连续失败上限', async () => {
    const deps = setup();
    const runtime = makeRuntime({ screen_snapshot: mockTool('screen_snapshot', 'read', okObserve) });
    const planner: TaskPlanner = { decide: async () => Promise.reject(new Error('输出中未找到 JSON 对象')) };

    const { final } = await collect(runTaskLoop({ deps, runtime, planner, run, allowedTools: [], visionCapable: false }));

    expect(final.status).toBe('failed');
    expect(final.stopReason).toBe('max_failures');
    expect(final.failureCount).toBe(15);
    expect(stepsOf().filter((s) => toModelText(s.error).includes('决策失败'))).toHaveLength(15);
  });

  it('tool 模式：工具返回正文注入下一次决策观察，模型不再盲调', async () => {
    const deps = setup();
    const runtime = makeRuntime({
      knowledge_search: mockTool('knowledge_search', 'read', async () => ({
        ok: true,
        output: '【片段1】黄俊杰，AI 全栈工程师，本科吉林大学，曾任职啪啪运动科技。',
        summary: '命中 1 个片段：简历',
      })),
    });
    const seenObservations: string[] = [];
    const planner: TaskPlanner = {
      async decide(input) {
        seenObservations.push(input.observation?.summary ?? '');
        if (!input.steps.some((s) => s.kind === 'action')) {
          return { action: 'tool', tool: 'knowledge_search', args: { query: '简历' }, reason: '检索简历' };
        }
        return { action: 'done', reason: '已取证', message: '规划如下…' };
      },
    };

    const { final } = await collect(
      runTaskLoop({
        deps,
        runtime,
        planner,
        run,
        allowedTools: ['knowledge_search'],
        visionCapable: false,
        observeMode: 'tool',
      }),
    );

    expect(final.status).toBe('completed');
    // 首轮：引导文案；动作后一轮：必须能看到工具真实正文与摘要
    expect(seenObservations[0]).toContain('请直接决策');
    expect(seenObservations[1]).toContain('黄俊杰，AI 全栈工程师');
    expect(seenObservations[1]).toContain('命中 1 个片段：简历');
  });
});
