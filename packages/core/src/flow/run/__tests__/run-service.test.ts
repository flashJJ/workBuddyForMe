import type { FlowHumanSubmitInput } from '@wbfm/shared/schemas';
import { createDatabase } from '@wbfm/database';
import {
  createWorkflowRepository,
  createWorkflowRunRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { beforeEach, describe, expect, it } from 'vitest';import type { SecretCipher } from '../../../secrets/cipher';
import { createPermissionService } from '../../../services/permission/permission-service';
import { createTaskGrantRegistry } from '../../../services/task/task-grants';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { Tool } from '../../../tools/types';
import type { ServiceDeps } from '../../../services/base/deps';
import { createFlowRunService, type FlowRunService } from '../run-service';
import { drain, graphDangerTool, graphHuman, graphStartEnd } from '../run-service.helpers';

describe('FlowRunService（M1 集成：落库/挂起/flow 工具）', () => {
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

  /** v0.9：createRun 即入队（队列驱动执行）；订阅返回只读事件生成器 */
  function startManual(workflowId: string): {
    runId: string;
    events: NonNullable<ReturnType<FlowRunService['subscribeRunEvents']>>;
  } {
    const runId = service.createRun({ workflowId, trigger: 'manual' });
    const events = service.subscribeRunEvents(runId)!;
    return { runId, events };
  }

  it('试运行 start→end：运行与节点记录落库，终态 succeeded', async () => {
    const wf = workflows.createWorkflow({ name: '最简' });
    workflows.addVersion(wf.id, graphStartEnd());
    const { runId, events } = startManual(wf.id);
    const all = await drain(events);
    expect(all.at(-1)?.type).toBe('run_succeeded');

    const run = runs.getRun(runId);
    expect(run?.status).toBe('succeeded');
    expect(run?.output).toBe('DONE');
    expect(run?.trigger).toBe('manual');
    const nodes = runs.listNodeExecutions(runId);
    expect(nodes.map((x) => `${x.nodeId}:${x.status}`)).toEqual([
      'start:succeeded',
      'end:succeeded',
    ]);
    expect(nodes.every((x) => x.durationMs >= 0)).toBe(true);
  });

  it('运行终态后回收事件缓冲：再次订阅走落库回放（返回 null）', async () => {
    const wf = workflows.createWorkflow({ name: '最简' });
    workflows.addVersion(wf.id, graphStartEnd());
    const { runId, events } = startManual(wf.id);
    await drain(events);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(service.subscribeRunEvents(runId)).toBeNull();
  });

  it('人工节点：事件挂起 → submitHuman 后继续；waiting_human 落库', async () => {
    const wf = workflows.createWorkflow({ name: '审核流' });
    workflows.addVersion(wf.id, graphHuman());
    const { runId, events } = startManual(wf.id);

    let submitted = false;
    let resumedAfterApprove = false;
    for await (const ev of events) {
      if (ev.type === 'node_waiting_human' && ev.nodeId === 'review') {
        expect(runs.getRun(runId)?.status).toBe('waiting_human');
        const body: FlowHumanSubmitInput = { nodeId: 'review', approved: true, values: {} };
        expect(service.submitHuman(runId, 'review', body)).toBe(true);
        submitted = true;
      }
      // v4.24 修复：批准后继续执行的下一个节点开始时，运行状态应回到 running
      if (ev.type === 'node_started' && ev.nodeId === 'end') {
        expect(runs.getRun(runId)?.status).toBe('running');
        resumedAfterApprove = true;
      }
    }
    expect(submitted).toBe(true);
    expect(resumedAfterApprove).toBe(true);
    expect(runs.getRun(runId)?.status).toBe('succeeded');
    expect(runs.getRun(runId)?.output).toBe(true);
  });

  it('danger 工具：挂起 → submitToolConfirmation 允许 → 执行并落库', async () => {
    const wf = workflows.createWorkflow({ name: '危险流' });
    workflows.addVersion(wf.id, graphDangerTool());
    const { runId, events } = startManual(wf.id);

    for await (const ev of events) {
      if (ev.type === 'node_waiting_human' && ev.nodeId === 't1') {
        expect(service.submitToolConfirmation(runId, 't1', true)).toBe(true);
      }
    }
    expect(runs.getRun(runId)?.status).toBe('succeeded');
    expect(runs.getRun(runId)?.output).toBe('已执行');
  });

  it('未发布的草稿不能以 chat 触发；发布后 resolveAsTool 返回 flow 工具', async () => {
    const wf = workflows.createWorkflow({ name: '周报', description: '整理周报' });
    expect(service.resolveAsTool(wf.id)).toBeNull();
    workflows.addVersion(wf.id, {
      ...graphStartEnd('WEEKLY'),
      nodes: [
        {
          id: 'start',
          type: 'start',
          position: { x: 0, y: 0 },
          config: { inputs: [{ name: 'topic', type: 'string', required: true }] },
        },
        { id: 'end', type: 'end', position: { x: 2, y: 0 }, config: { output: 'WEEKLY' } },
      ],
    });
    expect(() => service.createRun({ workflowId: wf.id, trigger: 'chat' })).toThrow(/尚未发布/);

    workflows.publishVersion(wf.id);
    const tool = service.resolveAsTool(wf.id);
    expect(tool?.name).toBe(`flow:${wf.id}`);
    expect(tool?.description).toBe('整理周报');
    expect((tool?.parameters as { required: string[] }).required).toEqual(['topic']);

    // 对话执行（非交互）：ToolResult.ok
    const seen: string[] = [];
    const result = await tool!.run(
      { topic: '本周' },
      {
        knowledgeBaseIds: [],
        retrieve: async () => [],
        onSubstep: (s) => seen.push(`${s.id}:${s.status}`),
      },
    );
    expect(result.ok).toBe(true);
    expect(result.output).toBe('WEEKLY');

    // v0.8 M3：节点执行映射为工具子步骤（实时回调 + 结果快照一致）
    expect(seen).toEqual(['start:running', 'start:ok', 'end:running', 'end:ok']);
    expect(result.substeps?.map((s) => `${s.id}:${s.status}`)).toEqual([
      'start:ok',
      'end:ok',
    ]);
    expect(result.substeps?.[0]?.label).toBe('开始');

    // 已发布流程出现在 listPublishedTools
    expect(service.listPublishedTools().map((t) => t.name)).toEqual([`flow:${wf.id}`]);
  });

});
