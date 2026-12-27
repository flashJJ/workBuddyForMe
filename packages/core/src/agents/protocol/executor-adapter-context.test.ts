import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createDatabase,
  createKnowledgeRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { AgentRunView, SubtaskSpec } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../secrets/cipher';
import type { ServiceDeps } from '../../services/base/deps';
import type { TaskPlanner, TaskPlannerInput } from '../../agent/types';
import { makeRuntime, mockTool, okObserve } from '../../agent/task-loop.helpers';
import { createExecutorAdapter, resolveAllowedTools } from './executor-adapter';

function makeSubtask(overrides: Partial<SubtaskSpec> = {}): SubtaskSpec {
  return {
    title: '查年假',
    brief: '检索制度库给出年假天数',
    acceptance: ['结论有证据'],
    ...overrides,
  };
}

describe('executor-adapter 工具上下文与白名单', () => {
  let db: DatabaseInstance;
  let deps: ServiceDeps;
  let agentRun: AgentRunView;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-exec-adapter-')));
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    agentRun = createAgentRunRepository(db).create({ assistantId: 'a1', goal: '年假几天' });
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('tool 模式：子任务要求/验收/授权库名/工具目录注入决策器（零工具 fail 热修）', async () => {
    const kb = createKnowledgeRepository(db).create({
      name: '我的简历',
      chunkSize: 500,
      chunkOverlap: 80,
    });
    const runtime = makeRuntime({
      knowledge_search: mockTool('knowledge_search', 'read', async () => ({
        ok: true,
        output: '简历片段',
        summary: '命中 1 片',
      })),
    });
    const seen: TaskPlannerInput[] = [];
    const planner: TaskPlanner = {
      async decide(input) {
        seen.push(input);
        return { action: 'done', reason: '无需工具', message: '完成' };
      },
    };
    const adapter = createExecutorAdapter({
      deps,
      runtime,
      run: agentRun,
      assistantKnowledgeBaseIds: [kb.id],
      resolvePlanner: () => ({
        planner,
        usage: { promptTokens: 0, completionTokens: 0 },
        visionCapable: false,
      }),
    });

    // 子任务不指定单库 → 继承助手绑定；toolScopes=knowledge → knowledge_search 在白名单
    await adapter.run(
      {
        goal: 'G',
        round: 0,
        subtask: makeSubtask({ title: '基于简历规划', toolScopes: ['knowledge'] }),
      },
      undefined,
    );

    const first = seen[0]!;
    expect(first.subtask?.brief).toBe('检索制度库给出年假天数');
    expect(first.subtask?.acceptance).toEqual(['结论有证据']);
    expect(first.knowledgeBaseNames).toEqual(['我的简历']);
    expect(first.allowedTools).toEqual(['knowledge_search']);
    expect(first.toolCatalog?.some((t) => t.startsWith('knowledge_search：'))).toBe(true);
  });

  it('v7.55：子任务单库已删除时回落全部绑定库（不向检索传悬空 ID）', async () => {
    const kb = createKnowledgeRepository(db).create({ name: '现存库', chunkSize: 500, chunkOverlap: 80 });
    const runtime = makeRuntime({
      knowledge_search: mockTool('knowledge_search', 'read', async () => ({ ok: true, output: 'x', summary: '1' })),
    });
    const seen: TaskPlannerInput[] = [];
    const planner: TaskPlanner = {
      async decide(input) {
        seen.push(input);
        return { action: 'done', reason: '完成', message: 'ok' };
      },
    };
    const adapter = createExecutorAdapter({
      deps,
      runtime,
      run: agentRun,
      assistantKnowledgeBaseIds: [kb.id],
      resolvePlanner: () => ({ planner, usage: { promptTokens: 0, completionTokens: 0 }, visionCapable: false }),
    });
    await adapter.run(
      { goal: 'G', round: 0, subtask: makeSubtask({ toolScopes: ['knowledge'], knowledgeBaseId: 'kb-gone' }) },
      undefined,
    );
    expect(seen[0]?.knowledgeBaseNames).toEqual(['现存库']);
  });

  it('resolveAllowedTools：knowledge/desktop/mcp 域展开，未知限定名原样透传', () => {
    const depsNoMcp = deps;
    expect(resolveAllowedTools(['knowledge'], depsNoMcp)).toEqual(['knowledge_search']);
    expect(resolveAllowedTools([], depsNoMcp)).toEqual([]);
    expect(resolveAllowedTools(['flow:wf-1', 'custom.tool'], depsNoMcp)).toEqual([
      'flow:wf-1',
      'custom.tool',
    ]);
    // mcp 服务器未连接 → 展开为空（不暴露不存在的工具）
    expect(resolveAllowedTools(['mcp:offline'], depsNoMcp)).toEqual([]);
  });

  it('v7.36-22：父能力快照强制 child ⊆ parent，越权工具被拒且零调用', async () => {
    let runs = 0;
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      mouse_click: mockTool('mouse_click', 'danger', async () => {
        runs += 1;
        return { ok: true, output: 'clicked', summary: 'click' };
      }),
    });
    const seen: string[][] = [];
    const planner: TaskPlanner = {
      async decide(input) {
        seen.push([...input.allowedTools]);
        if (input.steps.some((step) => step.kind === 'action')) {
          return { action: 'done', reason: '已收敛', message: '完成' };
        }
        return { action: 'tool', tool: 'mouse_click', args: {}, reason: '越权尝试' };
      },
    };
    const adapter = createExecutorAdapter({
      deps,
      runtime,
      run: agentRun,
      assistantKnowledgeBaseIds: [],
      parentCapability: { allowedTools: ['screen_snapshot'] },
      resolvePlanner: () => ({
        planner,
        usage: { promptTokens: 1, completionTokens: 1 },
        visionCapable: true,
      }),
    });
    const result = await adapter.run(
      { goal: 'G', round: 0, subtask: makeSubtask({ title: '桌面操作', toolScopes: ['desktop'] }) },
      undefined,
    );
    expect(seen[0]).toEqual(['screen_snapshot']);
    expect(runs).toBe(0);
    expect(result.outcome.summary).toBe('完成');
  });
});
