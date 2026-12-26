import { describe, expect, it } from 'vitest';
import {
  buildProjectSuggestionPrompt,
  collectProjectSuggestionInput,
  PROJECT_SUGGESTION_MESSAGE_CLIP,
  PROJECT_SUGGESTION_MIN_CONFIDENCE,
  PROJECT_SUGGESTION_SUMMARY_CLIP,
  PROJECT_SUGGESTION_TITLE_CLIP,
  parseProjectSuggestion,
} from './project-suggestion';

const candidates = [
  { id: 'p1', name: '论文项目' },
  { id: 'p2', name: '客户交付' },
];

describe('v7.43 项目归类建议纯函数', () => {
  it('上下文裁剪：长度上限、只保留 user/assistant 文本、过滤归档项目且不泄露敏感字段', () => {
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: '系统词' },
      { role: 'user', content: 'x'.repeat(PROJECT_SUGGESTION_MESSAGE_CLIP + 50) },
      ...Array.from({ length: 9 }, (_, index) => ({
        role: (index % 2 === 0 ? 'assistant' : 'user') as 'assistant' | 'user',
        content: `消息${index}`,
      })),
    ];
    const { input, insufficient } = collectProjectSuggestionInput({
      conversation: {
        title: '标'.repeat(PROJECT_SUGGESTION_TITLE_CLIP + 20),
        summary: '摘'.repeat(PROJECT_SUGGESTION_SUMMARY_CLIP + 20),
      },
      messages,
      projects: [
        {
          id: 'p1',
          name: '论文项目',
          description: 'd'.repeat(250),
          archivedAt: null,
          instructions: 'SECRET_INSTRUCTIONS',
          workingDirectory: '/SECRET_WORKDIR',
          knowledgeBaseIds: ['SECRET_KB'],
        } as never,
        { id: 'p-old', name: '旧项目', description: '', archivedAt: '2026-01-01' },
      ],
    });
    expect(insufficient).toBe(false);
    expect(input.title).toHaveLength(PROJECT_SUGGESTION_TITLE_CLIP);
    expect(input.summary).toHaveLength(PROJECT_SUGGESTION_SUMMARY_CLIP);
    expect(input.messages).toHaveLength(8);
    expect(input.messages.every((item) => item.role === 'user' || item.role === 'assistant')).toBe(
      true,
    );
    expect(input.messages.every((item) => item.text.length <= PROJECT_SUGGESTION_MESSAGE_CLIP)).toBe(
      true,
    );
    expect(input.projects).toHaveLength(1);
    expect(input.projects[0]!.name).toBe('论文项目');
    expect(input.projects[0]!.description).toHaveLength(200);
    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain('SECRET_INSTRUCTIONS');
    expect(serialized).not.toContain('SECRET_WORKDIR');
    expect(serialized).not.toContain('SECRET_KB');
    expect(serialized).not.toContain('系统词');
  });

  it('内容不足标记：无标题、无摘要、无消息时为 true', () => {
    const { insufficient } = collectProjectSuggestionInput({
      conversation: { title: '  ', summary: null },
      messages: [{ role: 'system', content: '忽略' }],
      projects: [],
    });
    expect(insufficient).toBe(true);
  });

  it('提示词：system 明确只读 / 不编造 ID，user 仅包含裁剪后的载荷', () => {
    const prompt = buildProjectSuggestionPrompt({
      title: '论文修改',
      summary: '',
      messages: [{ role: 'user', text: '帮我润色' }],
      projects: [{ id: 'p1', name: '论文项目', description: '毕业设计' }],
    });
    expect(prompt[0]!.role).toBe('system');
    expect(prompt[0]!.content).toContain('不得编造 projectId');
    expect(prompt[0]!.content).toContain('只做建议');
    const payload = JSON.parse(String(prompt[1]!.content)) as Record<string, unknown>;
    expect(payload).toEqual({
      conversation: { title: '论文修改', summary: '', messages: [{ role: 'user', text: '帮我润色' }] },
      projects: [{ id: 'p1', name: '论文项目', description: '毕业设计' }],
    });
  });

  it('解析 existing：容忍代码块、名称取白名单；未知 projectId 归一为 none', () => {
    const existing = parseProjectSuggestion(
      '```json\n{"decision":"existing","projectId":"p1","projectName":"伪造名","confidence":0.8,"reason":"主题一致"}\n```',
      candidates,
    );
    expect(existing).toEqual({
      decision: 'existing',
      projectId: 'p1',
      projectName: '论文项目',
      confidence: 0.8,
      reason: '主题一致',
    });
    const unknown = parseProjectSuggestion(
      JSON.stringify({ decision: 'existing', projectId: 'ghost', confidence: 0.9, reason: '猜测' }),
      candidates,
    );
    expect(unknown?.decision).toBe('none');
    if (unknown?.decision === 'none') expect(unknown.reason).toContain('候选列表');
  });

  it('解析 new：合法草稿、重名归一 existing、非法名称与低置信归一 none', () => {
    const created = parseProjectSuggestion(
      JSON.stringify({
        decision: 'new',
        name: '播客选题',
        emoji: '🎙️',
        description: '播客相关',
        confidence: 0.7,
        reason: '新主题',
      }),
      candidates,
    );
    expect(created).toEqual({
      decision: 'new',
      draft: { name: '播客选题', emoji: '🎙️', description: '播客相关' },
      confidence: 0.7,
      reason: '新主题',
    });

    const duplicate = parseProjectSuggestion(
      JSON.stringify({ decision: 'new', name: ' 客户交付 ', confidence: 0.8, reason: '同名' }),
      candidates,
    );
    expect(duplicate).toMatchObject({ decision: 'existing', projectId: 'p2' });

    const longName = parseProjectSuggestion(
      JSON.stringify({ decision: 'new', name: 'x'.repeat(61), confidence: 0.8, reason: '过长' }),
      candidates,
    );
    expect(longName?.decision).toBe('none');

    const low = parseProjectSuggestion(
      JSON.stringify({
        decision: 'existing',
        projectId: 'p1',
        confidence: PROJECT_SUGGESTION_MIN_CONFIDENCE - 0.01,
        reason: '不确定',
      }),
      candidates,
    );
    expect(low?.decision).toBe('none');
    if (low?.decision === 'none') expect(low.reason).toContain('置信度不足');
  });

  it('解析 none 与非法输出：none 保留理由；非法 JSON / 置信度越界 / 未知 decision 返回 null', () => {
    expect(
      parseProjectSuggestion(
        JSON.stringify({ decision: 'none', confidence: 0.2, reason: '信息不足' }),
        candidates,
      ),
    ).toEqual({ decision: 'none', confidence: 0.2, reason: '信息不足' });
    expect(parseProjectSuggestion('not json', candidates)).toBeNull();
    expect(
      parseProjectSuggestion(
        JSON.stringify({ decision: 'existing', projectId: 'p1', confidence: 1.2, reason: 'x' }),
        candidates,
      ),
    ).toBeNull();
    expect(
      parseProjectSuggestion(JSON.stringify({ decision: 'weird', confidence: 0.8 }), candidates),
    ).toBeNull();
  });
});
