/** TaskLoop 指示/审批一致性测试夹具（批次 16 从 task-loop-indicator.test.ts 外提，守 260 行预警） */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { DEFAULT_AGENT_POLICY, type TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import { createAuditService, type AuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';

type TaskStep = ReturnType<ReturnType<typeof createTaskRunRepository>['listSteps']>[number];

export interface IndicatorTestContext {
  audit: AuditService;
  makeDeps(extra?: Partial<ServiceDeps>): ServiceDeps;
  makeRun(goal: string, mode: 'confirm_each' | 'full_access'): TaskRunView;
  actionStep(runId: string): TaskStep | undefined;
  dispose(): void;
}

export function createIndicatorTestContext(): IndicatorTestContext {
  setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task4i-')));
  const db: DatabaseInstance = createDatabase();
  const ts = '2026-12-19T00:00:00.000Z';
  db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
  db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  const audit = createAuditService(db);

  return {
    audit,
    makeDeps(extra: Partial<ServiceDeps> = {}): ServiceDeps {
      return {
        db,
        cipher: createWebCipher(),
        agentPolicy: () => DEFAULT_AGENT_POLICY,
        audit,
        taskGrants: createTaskGrantRegistry(),
        ...extra,
      };
    },
    makeRun(goal: string, mode: 'confirm_each' | 'full_access'): TaskRunView {
      return createTaskRunRepository(db).createRun({
        conversationId: 'c1',
        assistantId: 'a1',
        goal,
        maxSteps: 12,
        permissionMode: mode,
      });
    },
    actionStep(runId: string) {
      return createTaskRunRepository(db).listSteps(runId).find((step) => step.kind === 'action');
    },
    dispose() {
      db.close();
      resetDataRootForTest();
    },
  };
}
