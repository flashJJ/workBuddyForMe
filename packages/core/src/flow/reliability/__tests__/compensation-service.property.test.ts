import { describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createFlowRunCompensationRepository,
  createWorkflowRepository,
  createWorkflowRunRepository,
} from '@wbfm/database';
import { FLOW_COMPENSATION_BACKOFF_MS, FLOW_COMPENSATION_MAX_ATTEMPTS } from '@wbfm/shared/schemas';
import type { FlowRunReplayService } from '../run-replay-service';
import { createFlowCompensationService } from '../compensation-service';

/**
 * v5.1 M5：补偿状态机属性测试（固定种子随机序列，不引入 fast-check）。
 * 不变式：
 * - attempt ∈ [1, 3]；
 * - pending ⟺ nextRetryAt ≠ null；
 * - 终态不再变化；
 * - 同一 root 只有一条补偿；
 * - 同一时刻重复 sweep 幂等。
 */

const T0 = new Date('2026-11-24T00:00:00.000Z');

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function createHarness() {
  const db = createDatabase(':memory:');
  const workflows = createWorkflowRepository(db);
  const runs = createWorkflowRunRepository(db);
  const compensations = createFlowRunCompensationRepository(db);
  const wf = workflows.createWorkflow({ name: '属性测试' });
  let current = new Date(T0);
  const replayOne = vi.fn(() => {
    const run = runs.createRun({ workflowId: wf.id, version: 1, trigger: 'schedule' });
    return { runId: run.id, parentRunId: null };
  });
  const service = createFlowCompensationService({
    runs,
    compensations,
    workflows,
    replay: { replayOne, replayBatch: vi.fn() } as unknown as FlowRunReplayService,
    now: () => new Date(current),
  });
  const root = runs.createRun({ workflowId: wf.id, version: 1, trigger: 'schedule' });
  runs.finishRun(root.id, 'failed', { error: { code: 'network', message: 'reset' } });
  service.onRunTerminal(runs.getRun(root.id)!);
  return {
    db,
    runs,
    compensations,
    service,
    rootId: root.id,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

describe('v5.1 补偿状态机属性', () => {
  it('50 组随机事件序列（1000 步）保持不变式', () => {
    const delays = [...FLOW_COMPENSATION_BACKOFF_MS, 3_600_000];
    for (let seed = 1; seed <= 50; seed += 1) {
      const random = lcg(seed * 7919);
      const h = createHarness();
      try {
        let terminal: string | null = null;
        for (let step = 0; step < 20; step += 1) {
          const action = Math.floor(random() * 4);
          if (action === 0) {
            h.advance(delays[Math.floor(random() * delays.length)]!);
          } else if (action === 1 || action === 2) {
            const before = h.service.sweep().started;
            const retrying = h.compensations.listRetrying();
            if (before > 0 && retrying.length > 0) {
              const lastRunId = retrying[0]!.lastRunId!;
              const outcome = Math.floor(random() * 4);
              if (outcome === 0) h.runs.finishRun(lastRunId, 'succeeded');
              else if (outcome === 1) h.runs.finishRun(lastRunId, 'cancelled');
              else if (outcome === 2) h.runs.finishRun(lastRunId, 'interrupted');
              else {
                const code = random() < 0.5 ? 'network' : 'auth';
                h.runs.finishRun(lastRunId, 'failed', { error: { code, message: code } });
              }
              h.service.onRunTerminal(h.runs.getRun(lastRunId)!);
            }
            // 同一时刻重复 sweep 不应再次启动
            expect(h.service.sweep().started).toBe(0);
          } else {
            h.service.recover();
          }

          const item = h.compensations.getByRootRun(h.rootId);
          if (!item) continue;
          expect(item.attempt).toBeGreaterThanOrEqual(1);
          expect(item.attempt).toBeLessThanOrEqual(FLOW_COMPENSATION_MAX_ATTEMPTS);
          if (item.state === 'pending') expect(item.nextRetryAt).not.toBeNull();
          else expect(item.nextRetryAt).toBeNull();
          if (terminal) expect(item.state).toBe(terminal);
          else if (['recovered', 'exhausted', 'cancelled'].includes(item.state)) {
            terminal = item.state;
          }
          expect(
            h.compensations.listByWorkflow(item.workflowId).filter(
              (row) => row.rootRunId === h.rootId,
            ),
          ).toHaveLength(1);
        }
      } finally {
        h.db.close();
      }
    }
  }, 120_000);
});
