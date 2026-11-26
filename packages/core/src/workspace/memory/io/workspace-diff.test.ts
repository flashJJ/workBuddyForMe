import { describe, expect, it } from 'vitest';
import { diffWorkspaceContent } from './workspace-diff';

describe('v5.4 工作区逐行 diff', () => {
  it('相同内容只产生上下文行', () => {
    const result = diffWorkspaceContent('# 标题\n第一行', '# 标题\n第一行');
    expect(result.truncated).toBe(false);
    expect(result.lines).toEqual([
      { type: 'context', text: '# 标题' },
      { type: 'context', text: '第一行' },
    ]);
  });

  it('新增、删除与上下文混合', () => {
    const result = diffWorkspaceContent('# 标题\n旧内容\n保留', '# 标题\n新内容\n保留');
    expect(result.lines).toEqual([
      { type: 'context', text: '# 标题' },
      { type: 'del', text: '旧内容' },
      { type: 'add', text: '新内容' },
      { type: 'context', text: '保留' },
    ]);
  });

  it('输出超过 400 行时标记截断', () => {
    const from = Array.from({ length: 500 }, (_, index) => `old-${index}`).join('\n');
    const to = Array.from({ length: 500 }, (_, index) => `new-${index}`).join('\n');
    const result = diffWorkspaceContent(from, to);
    expect(result.lines).toHaveLength(400);
    expect(result.truncated).toBe(true);
  });

  it('输入超过 1000 行时按上限截断并标记', () => {
    const from = Array.from({ length: 1_200 }, (_, index) => `line-${index}`).join('\n');
    const result = diffWorkspaceContent(from, from);
    expect(result.truncated).toBe(true);
  });
});
