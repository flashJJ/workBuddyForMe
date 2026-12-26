import { describe, expect, it } from 'vitest';
import type { TaskRunStatus, TaskRunView } from '@wbfm/shared/schemas';
import {
  buildNoOwnedTaskReply,
  buildOwnershipRejectionReply,
  classifyTaskOwnership,
  countOtherAssistantActive,
  isActiveTaskStatus,
  selectOwnedRuns,
} from './index';

function run(patch: Partial<TaskRunView> = {}): TaskRunView {
  return {
    id: 'run-1',
    conversationId: 'conv-a',
    assistantId: 'asst-a',
    goal: '整理周报',
    status: 'running',
    stepCount: 1,
    failureCount: 0,
    maxSteps: 50,
    stopReason: null,
    permissionMode: 'confirm_each',
    workspacePath: null,
    originScheduledTaskId: null,
    policyHash: null,
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
    finishedAt: null,
    ...patch,
  };
}

const ctx = { conversationId: 'conv-a', assistantId: 'asst-a' };

describe('v7.37 任务所有权纯函数', () => {
  it('owned / other_conversation / other_assistant 三态判定', () => {
    expect(classifyTaskOwnership(run(), ctx)).toBe('owned');
    expect(classifyTaskOwnership(run({ conversationId: 'conv-b' }), ctx)).toBe('other_conversation');
    expect(classifyTaskOwnership(run({ assistantId: 'asst-b' }), ctx)).toBe('other_assistant');
    // 助手不同优先于会话不同
    expect(classifyTaskOwnership(run({ assistantId: 'asst-b', conversationId: 'conv-b' }), ctx)).toBe('other_assistant');
  });

  it('切换形象/声线/模型不改变归属（这些字段不参与判定）', () => {
    const personaA = { ...run(), avatarModelId: 'haru', speakerId: 3 } as TaskRunView;
    const personaB = { ...run(), avatarModelId: 'nia', speakerId: 9 } as TaskRunView;
    expect(classifyTaskOwnership(personaA, ctx)).toBe('owned');
    expect(classifyTaskOwnership(personaB, ctx)).toBe('owned');
  });

  it('selectOwnedRuns 只返回当前会话+助手；其他助手活跃仅计数', () => {
    const runs = [
      run({ id: 'mine', status: 'running' }),
      run({ id: 'same-assistant-other-conv', conversationId: 'conv-b', status: 'running' }),
      run({ id: 'other-assistant-1', assistantId: 'asst-b', conversationId: 'conv-b', status: 'running' }),
      run({ id: 'other-assistant-2', assistantId: 'asst-b', conversationId: 'conv-b', status: 'paused' }),
      run({ id: 'other-assistant-done', assistantId: 'asst-b', conversationId: 'conv-b', status: 'completed' }),
    ];
    expect(selectOwnedRuns(runs, ctx).map((item) => item.id)).toEqual(['mine']);
    expect(countOtherAssistantActive(runs, ctx)).toBe(2);
  });

  it('活跃状态覆盖 queued/running/paused，终态不算活跃', () => {
    const statuses: TaskRunStatus[] = ['queued', 'running', 'paused', 'completed', 'failed', 'stopped'];
    expect(statuses.filter(isActiveTaskStatus)).toEqual(['queued', 'running', 'paused']);
  });

  it('固定解释：无活跃/有其他角色活跃（只计数）/跨归属拒绝（中英）', () => {
    expect(buildNoOwnedTaskReply({ otherAssistantActiveCount: 0, lang: 'zh-CN' })).toBe('当前没有进行中的任务。');
    expect(buildNoOwnedTaskReply({ otherAssistantActiveCount: 2, lang: 'zh-CN' })).toContain('其他角色有 2 个任务正在运行');
    expect(buildNoOwnedTaskReply({ otherAssistantActiveCount: 1, lang: 'en-US' })).toContain('1 task(s) are running under another assistant');
    expect(buildOwnershipRejectionReply('other_assistant', 'zh-CN')).toContain('其他角色');
    expect(buildOwnershipRejectionReply('other_conversation', 'en-US')).toContain('another conversation');
  });
});
