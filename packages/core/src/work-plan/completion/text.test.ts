import { describe, expect, it } from 'vitest';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { taskText, type TaskFinalResult } from './text';

function run(overrides: Partial<TaskRunView> = {}): TaskRunView {
  return {
    id: 'run-1',
    conversationId: 'c1',
    assistantId: 'a1',
    goal: '整理资料',
    status: 'completed',
    stepCount: 3,
    failureCount: 0,
    maxSteps: 20,
    stopReason: 'completed',
    permissionMode: 'smart_approve',
    workspacePath: null,
    originScheduledTaskId: null,
    policyHash: null,
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:01.000Z',
    finishedAt: '2026-12-26T00:00:01.000Z',
    ...overrides,
  };
}

const evidence = {
  boundaryStepIndex: 0,
  successfulActionCount: 2,
  successfulTools: ['window_list', 'mouse_click'],
  lastSuccessfulTool: 'mouse_click',
  lastSuccessfulStepIndex: 4,
  hasActionEvidence: true,
};

describe('taskText（v7.36 完成回投）', () => {
  it('executed：中文/英文附精简证据', () => {
    const final: TaskFinalResult = { message: '完成', outcomeKind: 'executed', evidenceSummary: evidence };
    expect(taskText(run(), 'zh-CN', final)).toBe('任务「整理资料」已完成：完成 执行证据：window_list、mouse_click（2 步）。');
    expect(taskText(run(), 'en-US', final)).toBe('Task "整理资料" finished: 完成 Evidence: window_list, mouse_click (2).');
  });

  it('qa：明确标注问答', () => {
    const final: TaskFinalResult = { message: '答案', outcomeKind: 'qa' };
    expect(taskText(run(), 'zh-CN', final)).toContain('已完成（问答）：答案');
    expect(taskText(run(), 'en-US', final)).toContain('completed (Q&A): 答案');
  });

  it('answered：不得说已完成', () => {
    const answered = run({ status: 'stopped', stopReason: 'answered' });
    const final: TaskFinalResult = { message: '只给出说明', outcomeKind: 'answered' };
    const zh = taskText(answered, 'zh-CN', final);
    const en = taskText(answered, 'en-US', final);
    expect(zh).toBe('任务「整理资料」已回复（未执行操作）：只给出说明');
    expect(zh).not.toContain('已完成');
    expect(en).toBe('Task "整理资料" answered without executing actions: 只给出说明');
    expect(en).not.toContain('finished');
  });

  it('旧任务缺 outcomeKind：completed 默认按 executed 兼容；stopped+answered 按 answered 兼容', () => {
    const legacy: TaskFinalResult = { message: '旧结果' };
    expect(taskText(run(), 'zh-CN', legacy)).toBe('任务「整理资料」已完成：旧结果');
    expect(taskText(run({ status: 'stopped', stopReason: 'answered' }), 'zh-CN', legacy)).toBe(
      '任务「整理资料」已回复（未执行操作）：旧结果',
    );
  });
});
