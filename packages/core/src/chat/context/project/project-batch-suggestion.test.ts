import { describe, expect, it } from 'vitest';
import {
  buildProjectBatchSuggestionPrompt,
  collectProjectBatchSuggestionInput,
  parseProjectBatchSuggestion,
  PROJECT_BATCH_SUGGESTION_MAX_CONVERSATIONS,
} from './project-batch-suggestion';

function item(index: number, message = `内容 ${index}`) {
  return {
    conversation: { id: `c${index}`, title: `会话 ${index}`, summary: '' },
    messages: [{ role: 'user' as const, content: message }],
  };
}

describe('v7.47 批量项目建议纯函数', () => {
  it('collect：最多 8 条、裁剪消息与候选项目、标记内容不足', () => {
    const conversations: Array<{
      conversation: { id: string; title: string; summary: string };
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    }> = Array.from({ length: 10 }, (_, index) => item(index + 1));
    conversations[3] = {
      conversation: { id: 'c4', title: '', summary: '' },
      messages: [],
    };
    const longMessage = '长'.repeat(500);
    conversations[4] = {
      conversation: { id: 'c5', title: '长消息', summary: '' },
      messages: [
        { role: 'user', content: '第一条' },
        { role: 'assistant', content: '第二条' },
        { role: 'user', content: longMessage },
        { role: 'assistant', content: '第四条' },
      ],
    };
    const projects = [
      ...Array.from({ length: 31 }, (_, index) => ({
        id: `p${index + 1}`,
        name: `项目 ${index + 1}`,
        description: '描述',
        archivedAt: null as string | null,
      })),
      { id: 'archived', name: '归档项目', description: '', archivedAt: '2026-01-01T00:00:00.000Z' },
    ];
    const result = collectProjectBatchSuggestionInput({ conversations, projects });

    expect(result.eligibleIds).toHaveLength(PROJECT_BATCH_SUGGESTION_MAX_CONVERSATIONS - 1);
    expect(result.insufficientIds).toEqual(['c4']);
    expect(result.input.projects).toHaveLength(30);
    expect(result.input.projects.map((project) => project.id)).not.toContain('archived');

    const c5 = result.input.conversations.find((entry) => entry.conversationId === 'c5')!;
    expect(c5.messages).toHaveLength(3);
    expect(c5.messages[0]?.text).toBe('第二条');
    expect(c5.messages[1]?.text).toHaveLength(160);
    expect(c5.messages[2]?.text).toBe('第四条');
  });

  it('buildPrompt：只包含裁剪后的会话与候选项目字段', () => {
    const { input } = collectProjectBatchSuggestionInput({
      conversations: [item(1)],
      projects: [{ id: 'p1', name: '论文', description: '毕业设计', archivedAt: null }],
    });
    const prompt = buildProjectBatchSuggestionPrompt(input);
    expect(prompt[0]?.role).toBe('system');
    const payload = JSON.parse(String(prompt[1]?.content)) as {
      conversations: Array<Record<string, unknown>>;
      projects: Array<Record<string, unknown>>;
    };
    expect(payload.conversations[0]).toMatchObject({
      conversationId: 'c1',
      title: '会话 1',
    });
    expect(payload.projects).toEqual([{ id: 'p1', name: '论文', description: '毕业设计' }]);
    expect(JSON.stringify(payload)).not.toContain('SECRET');
  });

  it('parse：白名单去重、低置信 / 非法项目归一 none、重名归一 existing、非法输出 null', () => {
    const candidates = [{ id: 'p1', name: '论文' }];
    const parsed = parseProjectBatchSuggestion(
      JSON.stringify({
        suggestions: [
          {
            conversationId: 'c1',
            decision: 'existing',
            projectId: 'p1',
            confidence: 0.86,
            reason: '主题一致',
          },
          {
            conversationId: 'c1',
            decision: 'none',
            confidence: 0.9,
            reason: '重复条目应忽略',
          },
          {
            conversationId: 'c2',
            decision: 'existing',
            projectId: 'ghost',
            confidence: 0.9,
            reason: '不在候选',
          },
          {
            conversationId: 'c3',
            decision: 'new',
            name: '论文',
            confidence: 0.8,
            reason: '重名归一',
          },
          {
            conversationId: 'c4',
            decision: 'new',
            name: '播客项目',
            confidence: 0.4,
            reason: '低置信',
          },
          { conversationId: 'ghost', decision: 'none', confidence: 0.5, reason: '未知会话' },
        ],
      }),
      candidates,
      ['c1', 'c2', 'c3', 'c4'],
    );
    expect(parsed?.size).toBe(4);
    expect(parsed?.get('c1')).toMatchObject({ decision: 'existing', projectId: 'p1' });
    expect(parsed?.get('c2')).toMatchObject({ decision: 'none' });
    expect(parsed?.get('c2')?.reason).toContain('不在候选列表');
    expect(parsed?.get('c3')).toMatchObject({ decision: 'existing', projectId: 'p1' });
    expect(parsed?.get('c4')).toMatchObject({ decision: 'none' });
    expect(parsed?.has('ghost')).toBe(false);

    expect(parseProjectBatchSuggestion('not-json', candidates, ['c1'])).toBeNull();
    expect(parseProjectBatchSuggestion('{"suggestions":{}}', candidates, ['c1'])).toBeNull();
  });
});
