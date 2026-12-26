import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTaskRunRepository } from '@wbfm/database';
import { DEFAULT_AGENT_POLICY, type TaskRunView } from '@wbfm/shared/schemas';
import { resetDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../secrets/cipher';
import { createAuditService } from '../../governance/audit';
import { compileSessionCapabilityView } from '../../tools/capability-view';
import type { ServiceDeps } from '../base/deps';
import type { TaskPlanner } from '../../agent/types';
import { createTaskRunnerService } from './task-runner-service';
import { createTaskGrantRegistry } from './task-grants';
import { createRunnerContext, makeRuntime, mockTool, okObserve } from './__tests__/task-runner-fixtures';

describe('v7.36-22 任务能力冻结与来源指纹', () => {
  let db: ReturnType<typeof createRunnerContext>['db'];
  let run: TaskRunView;

  beforeEach(() => {
    ({ db, run } = createRunnerContext());
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('启动冻结视图：以视图 allowedTools 为准并写 run_started 来源指纹审计（不含提示词）', async () => {
    const audit = createAuditService(db);
    const deps: ServiceDeps = {
      db,
      cipher: createWebCipher(),
      taskGrants: createTaskGrantRegistry(),
      audit,
    };
    let actionRuns = 0;
    const webSearch = mockTool('web_search', 'read', async () => {
      actionRuns += 1;
      return { ok: true, output: '搜索结果', summary: '搜索完成' };
    });
    const svc = createTaskRunnerService(
      deps,
      makeRuntime({ screen_snapshot: mockTool('screen_snapshot', 'read', okObserve), web_search: webSearch }),
    );
    const capabilityView = compileSessionCapabilityView({
      session: 'task',
      assistant: { id: 'a1', enabledTools: ['web_search'], memoryEnabled: false },
      permissionMode: 'confirm_each',
    });
    const frozenTools = [...capabilityView.allowedTools];
    const frozenFingerprint = capabilityView.sourceFingerprint;

    // 入口不再传 allowedTools：执行白名单必须来自冻结视图
    const planner: TaskPlanner = {
      async decide(input) {
        if (!input.steps.some((step) => step.kind === 'action')) {
          return { action: 'tool', tool: 'web_search', args: { query: 'x' }, reason: '搜索' };
        }
        return { action: 'done', reason: '完成', message: 'done' };
      },
    };
    for await (const _event of svc.start({
      run,
      planner,
      allowedTools: [],
      visionCapable: false,
      capabilityView,
    })) {
      /* drain */
    }
    await svc.awaitCompletion(run.id);
    expect(actionRuns).toBe(1);
    expect(frozenTools).toContain('web_search');
    const steps = createTaskRunRepository(db).listSteps(run.id);
    expect(steps.some((step) => step.kind === 'action' && step.status === 'completed')).toBe(true);
    const started = audit.list({ limit: 20 }).events.find((event) => event.kind === 'run_started');
    expect(started?.outcome).toContain('assistant:a1');
    expect(started?.outcome).toContain('session:task');
    expect(started?.outcome).toContain(`cap:${frozenFingerprint}`);
    expect(started?.outcome).not.toContain('测试');
  });

  it('运行中安全收紧实时生效：策略 deny 拒绝冻结视图内工具且零调用', async () => {
    const audit = createAuditService(db);
    const deps: ServiceDeps = {
      db,
      cipher: createWebCipher(),
      taskGrants: createTaskGrantRegistry(),
      audit,
      agentPolicy: () => ({
        ...DEFAULT_AGENT_POLICY,
        tools: { deny: ['web_search'], allow: [], dangerAllow: [] },
      }),
    };
    let actionRuns = 0;
    const webSearch = mockTool('web_search', 'read', async () => {
      actionRuns += 1;
      return { ok: true, output: '不应执行', summary: '不应执行' };
    });
    const svc = createTaskRunnerService(
      deps,
      makeRuntime({ screen_snapshot: mockTool('screen_snapshot', 'read', okObserve), web_search: webSearch }),
    );
    const capabilityView = compileSessionCapabilityView({
      session: 'task',
      assistant: { id: 'a1', enabledTools: ['web_search'], memoryEnabled: false },
    });
    const planner: TaskPlanner = {
      async decide(input) {
        if (!input.steps.some((step) => step.kind === 'action')) {
          return { action: 'tool', tool: 'web_search', args: { query: 'x' }, reason: '搜索' };
        }
        return { action: 'done', reason: '完成', message: 'done' };
      },
    };
    for await (const _event of svc.start({
      run,
      planner,
      allowedTools: [],
      visionCapable: false,
      capabilityView,
    })) {
      /* drain */
    }
    await svc.awaitCompletion(run.id);
    expect(actionRuns).toBe(0);
    const steps = createTaskRunRepository(db).listSteps(run.id);
    expect(steps.some((step) => step.kind === 'action' && step.status === 'failed')).toBe(true);
    const denied = audit
      .list({ limit: 20 })
      .events.find((event) => event.kind === 'policy_denied' && event.tool === 'web_search');
    expect(denied?.decision).toBe('deny');
  });
});
