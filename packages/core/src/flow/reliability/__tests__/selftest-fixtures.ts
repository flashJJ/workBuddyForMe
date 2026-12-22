import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import type { FlowRunReplayService } from '../run-replay-service';

export const T0 = new Date('2026-11-24T00:00:00.000Z');

export function withTempDatabase(fn: (db: DatabaseInstance) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'wbfm-selftest-'));
  const db = createDatabase(join(dir, 'selftest.db'));
  try {
    fn(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

export function stubReplay(): FlowRunReplayService {
  return {
    replayOne: () => ({ runId: '', parentRunId: null }),
    replayBatch: vi.fn(),
  } as unknown as FlowRunReplayService;
}
