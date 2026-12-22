import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { setDataRootForTest } from '@wbfm/config';
import type { TaskRunView } from '@wbfm/shared/schemas';
import type { Tool, ToolResult } from '../../../tools/types';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import type { TaskPlanner, TaskPlanDecision } from '../../../agent/types';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export function mockTool(name: string, permission: Tool['permission'], run: () => Promise<ToolResult>): Tool {
  return { name, description: '', parameters: {}, permission, run };
}
export const okObserve = () =>
  Promise.resolve({
    ok: true,
    output: '已截图',
    summary: '截图',
    images: [{ mimeType: 'image/png', dataBase64: PNG_BASE64 }],
  });
export function makeRuntime(tools: Record<string, Tool>): ToolRuntime {
  return {
    resolveTool: (name: string) =>
      tools[name] ? { tool: tools[name], source: 'builtin' } : null,
  } as unknown as ToolRuntime;
}
export function constantPlanner(decision: TaskPlanDecision): TaskPlanner {
  return { decide: async () => decision };
}

/** 建库并预置助手/会话/任务（每个用例独立数据目录） */
export function createRunnerContext(): { db: DatabaseInstance; run: TaskRunView } {
  setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-runner-')));
  const db = createDatabase();
  const ts = '2026-09-30T00:00:00.000Z';
  db.prepare(
    `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`,
  ).run(ts, ts);
  db.prepare(
    `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`,
  ).run(ts, ts);
  const run = createTaskRunRepository(db).createRun({
    conversationId: 'c1',
    assistantId: 'a1',
    goal: '测试',
    maxSteps: 5,
  });
  return { db, run };
}
