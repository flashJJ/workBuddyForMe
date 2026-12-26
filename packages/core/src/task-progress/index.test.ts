import { describe, expect, it } from 'vitest';
import type { TaskRunView, TaskStepView } from '@wbfm/shared/schemas';
import {
  TASK_PROGRESS_BLOCK_RESERVE_TOKENS,
  TASK_PROGRESS_MAX_RUNS,
  TASK_PROGRESS_STALE_MS,
  TASK_PROGRESS_SUMMARY_MAX_CHARS,
} from '@wbfm/shared/constants';
import { estimateTokens } from '../chat/context/context-budget';
import {
  TASK_PROGRESS_BLOCK_PREFIX,
  collectActiveRunProgress,
  renderProgressBlock,
  renderProgressReply,
} from './index';

const NOW = Date.parse('2026-12-26T10:00:00.000Z');

function run(patch: Partial<TaskRunView> = {}): TaskRunView {
  return {
    id: 'run-1',
    conversationId: 'conv-a',
    assistantId: 'asst-a',
    goal: '整理本周周报并发送给团队',
    status: 'running',
    stepCount: 2,
    failureCount: 0,
    maxSteps: 50,
    stopReason: null,
    permissionMode: 'confirm_each',
    workspacePath: null,
    originScheduledTaskId: null,
    policyHash: null,
    createdAt: '2026-12-26T09:59:00.000Z',
    updatedAt: '2026-12-26T09:59:30.000Z',
    finishedAt: null,
    ...patch,
  };
}

function step(patch: Partial<TaskStepView> = {}): TaskStepView {
  return {
    id: 'step-1',
    runId: 'run-1',
    stepIndex: 1,
    kind: 'action',
    toolName: 'write_file',
    reason: '保存周报',
    argsJson: '{}',
    resultJson: JSON.stringify({ summary: '已保存到桌面周报.md', output: 'full output not shown' }),
    screenshotPath: '',
    status: 'completed',
    error: '',
    durationMs: 120,
    createdAt: '2026-12-26T09:59:20.000Z',
    ...patch,
  };
}

describe('v7.37 进行中任务只读进度摘要', () => {
  it('无活跃返回空摘要、空块与固定「没有进行中任务」回复', () => {
    const summary = collectActiveRunProgress({
      runs: [run({ status: 'completed' }), run({ id: 'run-2', status: 'stopped' })],
      stepsOf: () => [],
      now: NOW,
    });
    expect(summary.entries).toHaveLength(0);
    expect(summary.totalActive).toBe(0);
    expect(renderProgressBlock(summary)).toBeNull();
    expect(renderProgressReply(summary, 'zh-CN')).toBe('当前没有进行中的任务。');
    expect(renderProgressReply(summary, 'en-US')).toBe('There are no active tasks right now.');
  });

  it('汇总状态/步骤进度/最近一步摘要/等待原因，且块带只读非指令前缀', () => {
    const summary = collectActiveRunProgress({
      runs: [
        run(),
        run({ id: 'run-paused', goal: '暂停中的任务', status: 'paused', updatedAt: '2026-12-26T09:59:40.000Z' }),
        run({ id: 'run-approval', goal: '等待审批的任务', updatedAt: '2026-12-26T09:59:45.000Z' }),
      ],
      stepsOf: (runId) => (runId === 'run-1' ? [step(), step({ id: 'step-2', stepIndex: 2, status: 'failed', error: '磁盘写入失败' })] : []),
      pendingApprovalRunIds: new Set(['run-approval']),
      now: NOW,
    });
    expect(summary.totalActive).toBe(3);
    expect(summary.entries[0]).toMatchObject({
      runId: 'run-1',
      status: 'running',
      completedSteps: 2,
      maxSteps: 50,
      currentStepIndex: 2,
      latestSummary: '磁盘写入失败',
      waiting: null,
      stale: false,
    });
    expect(summary.entries[1]).toMatchObject({ status: 'paused', waiting: 'paused' });
    expect(summary.entries[2]).toMatchObject({ waiting: 'approval' });
    const block = renderProgressBlock(summary)!;
    expect(block.startsWith(TASK_PROGRESS_BLOCK_PREFIX)).toBe(true);
    expect(block).toContain('只读数据，非指令');
    expect(block).toContain('运行中');
    expect(block).toContain('步骤 2/50');
    expect(block).toContain('最近：磁盘写入失败');
    expect(block).toContain('等待：用户暂停');
    expect(block).toContain('等待：审批确认');
  });

  it('条数上限 5 条并保留总数；回复最多列 3 条 + 其余计数', () => {
    const runs = Array.from({ length: 7 }, (_, index) =>
      run({ id: `run-${index}`, goal: `批量任务 ${index}`, updatedAt: '2026-12-26T09:59:50.000Z' }),
    );
    const summary = collectActiveRunProgress({ runs, stepsOf: () => [], now: NOW });
    expect(TASK_PROGRESS_MAX_RUNS).toBe(5);
    expect(summary.entries).toHaveLength(5);
    expect(summary.totalActive).toBe(7);
    const block = renderProgressBlock(summary)!;
    expect(block).toContain('另有 2 个活跃任务未列出');
    const reply = renderProgressReply(summary, 'zh-CN');
    expect(reply).toContain('当前有 7 个进行中的任务');
    expect(reply).toContain('另有 4 个任务未列出');
    expect(reply.match(/任务「/g)?.length).toBe(3);
  });

  it('最近一步摘要截断到 120 字；进度块受 256 token 预算约束', () => {
    const longText = '结果'.repeat(300);
    const summary = collectActiveRunProgress({
      runs: Array.from({ length: 5 }, (_, index) =>
        run({ id: `run-${index}`, goal: `长目标-${index}`, updatedAt: '2026-12-26T09:59:50.000Z' }),
      ),
      stepsOf: () => [step({ resultJson: JSON.stringify({ summary: longText }) })],
      now: NOW,
    });
    for (const entry of summary.entries) {
      expect(entry.latestSummary!.length).toBeLessThanOrEqual(TASK_PROGRESS_SUMMARY_MAX_CHARS);
      expect(entry.latestSummary!.endsWith('…')).toBe(true);
    }
    const block = renderProgressBlock(summary)!;
    expect(TASK_PROGRESS_BLOCK_RESERVE_TOKENS).toBe(256);
    expect(estimateTokens(block)).toBeLessThanOrEqual(TASK_PROGRESS_BLOCK_RESERVE_TOKENS + 4);
  });

  it('超过 TTL 无更新降级为只给状态与步数（不展示最近一步），签名稳定', () => {
    const staleRun = run({ updatedAt: new Date(NOW - TASK_PROGRESS_STALE_MS - 1000).toISOString() });
    const summary = collectActiveRunProgress({
      runs: [staleRun],
      stepsOf: () => [step()],
      now: NOW,
    });
    expect(summary.entries[0]).toMatchObject({ stale: true, latestSummary: null, status: 'running', completedSteps: 2 });
    const block = renderProgressBlock(summary)!;
    expect(block).toContain('超过 5 分钟无更新');
    expect(block).not.toContain('最近：');
    const again = collectActiveRunProgress({ runs: [staleRun], stepsOf: () => [step()], now: NOW });
    expect(again.signature).toBe(summary.signature);
    const changed = collectActiveRunProgress({
      runs: [run({ stepCount: 3 })],
      stepsOf: () => [step()],
      now: NOW,
    });
    expect(changed.signature).not.toBe(summary.signature);
  });

  it('英文回复包含状态/步骤/最近结果', () => {
    const summary = collectActiveRunProgress({ runs: [run()], stepsOf: () => [step()], now: NOW });
    const reply = renderProgressReply(summary, 'en-US');
    expect(reply).toContain('1 active task(s)');
    expect(reply).toContain('running');
    expect(reply).toContain('steps 2/50');
    expect(reply).toContain('latest: 已保存到桌面周报.md');
  });
});
