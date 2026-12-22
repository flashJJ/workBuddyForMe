import { beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createWorkflowRepository, createWorkflowRunRepository, type DatabaseInstance } from '@wbfm/database';
import type { SecretCipher } from '../../../secrets/cipher';
import { createPermissionService } from '../../../services/permission/permission-service';
import { createTaskGrantRegistry } from '../../../services/task/task-grants';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { Tool } from '../../../tools/types';
import type { ServiceDeps } from '../../../services/base/deps';
import { createFlowRunService, type FlowRunService } from '../run-service';
import { drain, graphHuman, graphStartEnd } from '../run-service.helpers';
import type { FlowEventPayload } from '../../graph/types';

describe('FlowRunService（M1 运行时：生产版本/取消/多观察者/恢复）', () => {
  let db: DatabaseInstance;
  let service: FlowRunService;
  let workflows: ReturnType<typeof createWorkflowRepository>;
  let runs: ReturnType<typeof createWorkflowRunRepository>;
  let deps: ServiceDeps;
  let runtime: ToolRuntime;
  const dangerTool: Tool = {
    name: 'danger_tool',
    description: '危险工具',
    parameters: { type: 'object' },
    permission: 'danger',
    async run() {
      return { ok: true, output: 'X', summary: '已执行' };
    },
  };

  beforeEach(() => {
    db = createDatabase(':memory:');
    workflows = createWorkflowRepository(db);
    runs = createWorkflowRunRepository(db);
    deps = {
      db,
      cipher: {} as SecretCipher,
      permissions: createPermissionService({ db, cipher: {} as SecretCipher }),
      taskGrants: createTaskGrantRegistry(),
    };
    runtime = {
      resolveTool: (name: string) =>
        name === 'danger_tool' ? { tool: dangerTool, source: 'builtin' } : null,
    } as unknown as ToolRuntime;
    service = createFlowRunService({ deps, runtime, workflows, runs });
  });

  function startManual(workflowId: string): {
    runId: string;
    events: NonNullable<ReturnType<FlowRunService['subscribeRunEvents']>>;
  } {
    const runId = service.createRun({ workflowId, trigger: 'manual' });
    const events = service.subscribeRunEvents(runId)!;
    return { runId, events };
  }

  it('v2.14 生产版本：保存草稿不影响运行；设为生产后立即切换', () => {
    const wf = workflows.createWorkflow({ name: '生产流' });
    const withField = (field: string) => ({
      nodes: [
        {
          id: 'start',
          type: 'start' as const,
          position: { x: 0, y: 0 },
          config: { inputs: [{ name: field, type: 'string' as const, required: true }] },
        },
        { id: 'end', type: 'end' as const, position: { x: 200, y: 0 }, config: {} },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });

    workflows.addVersion(wf.id, withField('topic'));
    workflows.publishVersion(wf.id);
    workflows.addVersion(wf.id, withField('question'));
    expect(workflows.getWorkflow(wf.id)?.status).toBe('draft');
    expect(workflows.getWorkflow(wf.id)?.publishedVersion).toBe(1);

    const firstRun = service.createRun({ workflowId: wf.id, trigger: 'chat', input: {} });
    expect(runs.getRun(firstRun)?.version).toBe(1);
    expect((service.resolveAsTool(wf.id)?.parameters as { required: string[] }).required).toEqual([
      'topic',
    ]);
    expect(service.listPublishedTools().map((tool) => tool.name)).toEqual([`flow:${wf.id}`]);

    workflows.setProductionVersion(wf.id, 2);
    const secondRun = service.createRun({ workflowId: wf.id, trigger: 'chat', input: {} });
    expect(runs.getRun(secondRun)?.version).toBe(2);
    expect((service.resolveAsTool(wf.id)?.parameters as { required: string[] }).required).toEqual([
      'question',
    ]);
    expect(workflows.getWorkflow(wf.id)?.currentVersion).toBe(2);
  });

  it('取消运行：cancel 后事件流收敛为 cancelled', async () => {
    const wf = workflows.createWorkflow({ name: '人工长流' });
    workflows.addVersion(wf.id, graphHuman());
    const { runId, events } = startManual(wf.id);

    const seen: FlowEventPayload[] = [];
    for await (const event of events) {
      seen.push(event);
      if (event.type === 'run_started') {
        expect(service.cancel(runId)).toBe(true);
      }
    }
    expect(seen.at(-1)?.type).toBe('run_cancelled');
    expect(runs.getRun(runId)?.status).toBe('cancelled');
  });

  it('v0.9 多观察者：两个订阅看到一致事件序列，订阅断开不影响执行', async () => {
    const wf = workflows.createWorkflow({ name: '最简' });
    workflows.addVersion(wf.id, graphStartEnd());
    const runId = service.createRun({ workflowId: wf.id, trigger: 'manual' });

    // 第一个订阅收到 run_started 后立即断开（return 结束生成器）
    async function firstEvents(): Promise<FlowEventPayload['type'][]> {
      const types: FlowEventPayload['type'][] = [];
      for await (const event of service.subscribeRunEvents(runId)!) {
        types.push(event.type);
        if (types.length >= 1) return types; // 提前断开
      }
      return types;
    }
    const first = await firstEvents();
    expect(first).toEqual(['run_started']);

    // 第二个订阅仍可完整观察（缓冲补发 + 实时），运行终态 succeeded
    const all = await drain(service.subscribeRunEvents(runId)!);
    expect(all.at(-1)?.type).toBe('run_succeeded');
    expect(runs.getRun(runId)?.status).toBe('succeeded');
  });

  it('v0.9 终态运行无缓冲时 subscribeRunEvents 返回 null（交路由落库回放）', async () => {
    const wf = workflows.createWorkflow({ name: '最简' });
    workflows.addVersion(wf.id, graphStartEnd());
    await drain(startManual(wf.id).events);
    // 模拟进程重启：新建 service（新总线无缓冲），终态运行订阅返回 null，在途行恢复
    const second = createFlowRunService({ deps, runtime, workflows, runs });
    const runId = runs.listRunsByWorkflow(wf.id, 1)[0]!.id;
    expect(second.subscribeRunEvents(runId)).toBeNull();
    expect(second.isActive(runId)).toBe(false);
  });

  it('v4.23 启动恢复：queued 与空检查点在途运行自动续跑', async () => {
    const done = workflows.createWorkflow({ name: '已完成图' });
    workflows.addVersion(done.id, graphStartEnd());
    // 模拟上一进程残留：一条 queued、一条 running（无任何节点进度）
    const queuedId = runs.createRun({ workflowId: done.id, version: 1, trigger: 'manual' }).id;
    const stuckId = runs.createRun({ workflowId: done.id, version: 1, trigger: 'manual' }).id;
    runs.claimQueued(stuckId);

    const recovered = createFlowRunService({ deps, runtime, workflows, runs });

    await expect
      .poll(() => runs.getRun(queuedId)?.status, { timeout: 5_000, interval: 25 })
      .toBe('succeeded');
    await expect
      .poll(() => runs.getRun(stuckId)?.status, { timeout: 5_000, interval: 25 })
      .toBe('succeeded');
    expect(recovered.isActive(stuckId)).toBe(false);
  });
});
