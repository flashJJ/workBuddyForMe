/** agent-runner 协作场景测试夹具（批次 16 从 agent-runner.test.ts 外提，守 260 行预警） */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';

export function setupRunnerTestDb(): DatabaseInstance {
  setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-agent-runner-')));
  return createDatabase(':memory:');
}

export function disposeRunnerTestDb(db: DatabaseInstance): void {
  db.close();
  resetDataRootForTest();
}
