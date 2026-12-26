import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { DEFAULT_AGENT_POLICY, type TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import { createPermissionService } from '../../../../services/permission/permission-service';
import { createPendingConfirmations } from '../../../../services/task/pending-confirmations';
import { createAuditService, type AuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';
import type { Tool, ToolContext, ToolResult } from '../../../../tools/types';
import { runTaskLoop } from '../../../task-loop';
import { createTaskLoopControl } from '../../../control';
import { collect, makeRuntime, mockTool, okObserve, sequencePlanner } from '../../../task-loop.helpers';

describe('v7.10 Task 5：TaskLoop MCP 取消/停止/禁止自动重放（TR-5.1/TR-5.2）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task5-')));
    db = createDatabase();
    const ts = '2026-12-19T00:00:00.000Z';
    db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
    db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function makeDeps(extra: Partial<ServiceDeps> = {}): ServiceDeps & { audit: AuditService } {
    return {
      db,
      cipher: createWebCipher(),
      agentPolicy: () => DEFAULT_AGENT_POLICY,
      audit: createAuditService(db),
      taskGrants: createTaskGrantRegistry(),
      ...extra,
    };
  }

  function makeRun(goal: string, permissionMode: 'full_access' | 'confirm_each' = 'full_access'): TaskRunView {
    return createTaskRunRepository(db).createRun({
      conversationId: 'c1', assistantId: 'a1', goal, maxSteps: 12, permissionMode,
    });
  }

  function mcpWriteTool(impl: (rawArgs?: unknown, ctx?: ToolContext) => Promise<ToolResult>): Tool {
    return mockTool('mcp:demo:write_file', 'write', impl);
  }

  it('outcomeUnknown 写入步骤并记审计；相同工具+参数的自动重放被拒绝（不二次调用）', async () => {
    const deps = makeDeps();
    const run = makeRun('MCP 写调用结果未知不重放');
    const write = mcpWriteTool(async () => ({
      ok: false,
      output: 'MCP 写调用结果未知（取消后服务端未确认；请求可能已生效，不会自动重试）。',
      summary: '结果未知（可能已执行）',
      outcomeUnknown: true,
    }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      'mcp:demo:write_file': write,
    });
    const planner = sequencePlanner([
      { action: 'tool', tool: 'mcp:demo:write_file', args: { path: 'a.txt', text: 'hi' }, reason: '写文件' },
      { action: 'tool', tool: 'mcp:demo:write_file', args: { path: 'a.txt', text: 'hi' }, reason: '自动重试' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);
    const { final } = await collect(runTaskLoop({
      deps, runtime, planner, run,
      allowedTools: ['mcp:demo:write_file'], visionCapable: false,
    }));
    expect(final.status).toBe('stopped');
    expect(final.stopReason).toBe('answered');
    expect(write.run).toHaveBeenCalledTimes(1);
    const actionSteps = createTaskRunRepository(db).listSteps(run.id).filter((s) => s.kind === 'action');
    expect(actionSteps).toHaveLength(2);
    expect(actionSteps[0]?.status).toBe('failed');
    expect(actionSteps[0]?.error).toContain('结果未知');
    const firstResult = JSON.parse(actionSteps[0]!.resultJson!) as Record<string, unknown>;
    expect(firstResult.outcomeUnknown).toBe(true);
    expect(actionSteps[1]?.status).toBe('failed');
    expect(actionSteps[1]?.error).toContain('禁止自动重放');
    const audits = deps.audit.list({ kind: 'action_outcome_unknown', limit: 10 }).events;
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actor: 'agent', runId: run.id, tool: 'mcp:demo:write_file' });
  });

  it('观察阶段收到停止：不进入决策/工具调用；执行中收到停止：不发起后续调用并如实落 outcomeUnknown', async () => {
    const deps = makeDeps();
    const run = makeRun('停止传播');
    const controller = new AbortController();
    const decide = vi.fn(async () => ({ action: 'tool' as const, tool: 'window_list', args: {}, reason: 'r' }));
    const windowTool = mockTool('window_list', 'read', async () => ({ ok: true, output: 'ok', summary: 'ok' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', async () => {
        controller.abort();
        return okObserve();
      }),
      window_list: windowTool,
    });
    const observeStop = await collect(runTaskLoop({
      deps, runtime, planner: { decide }, run, allowedTools: ['window_list'],
      visionCapable: false, signal: controller.signal,
    }));
    expect(observeStop.final.status).toBe('stopped');
    expect(decide).not.toHaveBeenCalled();
    expect(windowTool.run).not.toHaveBeenCalled();

    const run2 = makeRun('执行中停止');
    const controller2 = new AbortController();
    const control = createTaskLoopControl();
    let captured: AbortSignal | undefined;
    const write = mcpWriteTool(async (_args, ctx) => {
      captured = ctx?.signal;
      controller2.abort();
      control.stop();
      return {
        ok: false,
        output: 'MCP 写调用结果未知（停止后取消等待超时；请求可能已生效，不会自动重试）。',
        summary: '结果未知（可能已执行）',
        outcomeUnknown: true,
      };
    });
    const after = mockTool('window_list', 'read', async () => ({ ok: true, output: 'never', summary: 'never' }));
    const runtime2 = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      'mcp:demo:write_file': write,
      window_list: after,
    });
    const planner2 = sequencePlanner([
      { action: 'tool', tool: 'mcp:demo:write_file', args: { path: 'b.txt' }, reason: '写' },
      { action: 'tool', tool: 'window_list', args: {}, reason: '后续读取' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);
    const { final } = await collect(runTaskLoop({
      deps, runtime: runtime2, planner: planner2, run: run2, allowedTools: ['mcp:demo:write_file', 'window_list'],
      visionCapable: false, signal: controller2.signal, control,
    }));
    expect(final.status).toBe('stopped');
    expect(final.stopReason).toBe('user_stop');
    expect(captured?.aborted).toBe(true);
    expect(write.run).toHaveBeenCalledTimes(1);
    expect(after.run).not.toHaveBeenCalled();
    expect(deps.audit.list({ kind: 'action_outcome_unknown', limit: 10 }).events.length).toBeGreaterThanOrEqual(1);
  });

  it('等待审批时停止：审批 signal abort 自动拒绝且不调用 MCP 写工具', async () => {
    const confirmations = createPendingConfirmations(60_000);
    const deps = makeDeps({
      confirmations,
      permissions: createPermissionService({ db, cipher: createWebCipher() }),
    });
    const run = makeRun('等待审批停止', 'confirm_each');
    const controller = new AbortController();
    const control = createTaskLoopControl();
    const write = mcpWriteTool(async () => ({ ok: true, output: 'never', summary: 'never' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      'mcp:demo:write_file': write,
    });
    const planner = sequencePlanner([
      { action: 'tool', tool: 'mcp:demo:write_file', args: { path: 'c.txt' }, reason: '写' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);
    const events: unknown[] = [];
    const running = collect(runTaskLoop({
      deps, runtime, planner, run, allowedTools: ['mcp:demo:write_file'],
      visionCapable: false, signal: controller.signal, control,
    }), (e) => events.push(e));
    for (let i = 0; i < 50 && confirmations.size() === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(events.some((event) => (event as { event?: string }).event === 'tool_confirmation_required')).toBe(true);
    expect(confirmations.size()).toBe(1);
    controller.abort();
    control.stop();
    const { final } = await running;
    expect(final.status).toBe('stopped');
    expect(write.run).not.toHaveBeenCalled();
    expect(confirmations.size()).toBe(0);
  });
});
