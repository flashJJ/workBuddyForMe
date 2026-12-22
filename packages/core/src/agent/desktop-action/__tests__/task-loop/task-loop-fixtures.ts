/** TaskLoop 桌面动作接入测试夹具（从 task-loop-task4.test.ts 外提，守 260 行预警） */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { DEFAULT_AGENT_POLICY, type TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import { createAuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';

export function setupTask4Database(): DatabaseInstance {
  setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task4-')));
  const db = createDatabase();
  const ts = '2026-12-19T00:00:00.000Z';
  db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
  db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  return db;
}

export function disposeTask4Database(db: DatabaseInstance): void {
  db.close();
  resetDataRootForTest();
}

export function makeTask4Deps(db: DatabaseInstance): ServiceDeps {
  return {
    db,
    cipher: createWebCipher(),
    agentPolicy: () => DEFAULT_AGENT_POLICY,
    audit: createAuditService(db),
    taskGrants: createTaskGrantRegistry(),
  };
}

export function makeTask4Run(db: DatabaseInstance, goal: string, maxSteps = 12): TaskRunView {
  return createTaskRunRepository(db).createRun({
    conversationId: 'c1',
    assistantId: 'a1',
    goal,
    maxSteps,
    permissionMode: 'full_access',
  });
}

export function task4ActionSteps(db: DatabaseInstance, runId: string) {
  return createTaskRunRepository(db)
    .listSteps(runId)
    .filter((step) => step.kind === 'action');
}
