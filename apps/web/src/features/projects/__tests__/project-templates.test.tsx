// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Assistant, KnowledgeBase } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ProjectDialog } from '../project-dialog';

const apiPost = vi.hoisted(() =>
  vi.fn(async (_path: string, _body?: Record<string, unknown>) => ({})),
);
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost };
});

const ASSISTANTS = [{ id: 'a1', name: '通用助手', emoji: '🤖' }] as unknown as Assistant[];
const KNOWLEDGE_BASES = [{ id: 'kb1', name: '资料库' }] as unknown as KnowledgeBase[];

afterEach(() => vi.clearAllMocks());

describe('v7.44 项目模板', () => {
  it('新建项目选择模板后预填字段且仍可修改保存', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ProjectDialog
        open
        project={null}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    fireEvent.keyDown(screen.getByTestId('project-template-select'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: /论文写作/ }));

    const name = screen.getByLabelText('项目名称');
    expect(name).toHaveValue('论文写作');
    expect(screen.getByLabelText('图标（emoji）')).toHaveValue('📚');
    expect(screen.getByLabelText('描述')).toHaveValue('文献整理、提纲与论文写作');
    expect(screen.getByLabelText('项目约定')).toHaveValue(
      '围绕论文题目与目标期刊整理文献、提纲和论证；引用需标注来源，不编造参考文献。',
    );

    await user.clear(name);
    await user.type(name, '毕业论文');
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiPost).mock.calls[0]?.[1]).toMatchObject({
      name: '毕业论文',
      emoji: '📚',
      description: '文献整理、提纲与论文写作',
      instructions:
        '围绕论文题目与目标期刊整理文献、提纲和论证；引用需标注来源，不编造参考文献。',
      defaultAssistantId: null,
      knowledgeBaseIds: [],
    });
  });

  it('编辑项目时不显示模板选择入口', () => {
    renderWithProviders(
      <ProjectDialog
        open
        project={{
          id: 'p1',
          name: '已有项目',
          emoji: null,
          color: null,
          description: '',
          instructions: '',
          defaultAssistantId: null,
          knowledgeBaseIds: [],
          workingDirectory: null,
          pinned: false,
          archivedAt: null,
          conversationCount: 0,
          lastMessageAt: null,
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        }}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('project-template-select')).toBeNull();
  });
});
