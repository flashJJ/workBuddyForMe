// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Assistant, KnowledgeBase, ProjectSummary } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ProjectDialog } from '../project-dialog';

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    apiPost: vi.fn(async () => ({})),
    apiPatch: vi.fn(async () => ({})),
    apiDelete: vi.fn(async () => ({ id: 'p1', unbound: 0 })),
  };
});

// eslint-disable-next-line import/first
import { apiDelete, apiPatch, apiPost } from '@/lib/api/client';

const ASSISTANTS = [
  { id: 'a1', name: '通用助手', emoji: '🤖' },
  { id: 'a2', name: '写作助手', emoji: '✍️' },
] as unknown as Assistant[];

const KNOWLEDGE_BASES = [
  { id: 'kb1', name: '产品资料库' },
  { id: 'kb2', name: '合同库' },
] as unknown as KnowledgeBase[];

const PROJECT: ProjectSummary = {
  id: 'p1',
  name: '论文',
  emoji: '📚',
  color: null,
  description: '毕业设计',
  instructions: '先查资料再回答',
  defaultAssistantId: 'a1',
  knowledgeBaseIds: ['kb1'],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 1,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

afterEach(() => {
  vi.clearAllMocks();
  delete (window as unknown as { wbfm?: unknown }).wbfm;
});

describe('ProjectDialog', () => {
  it('新建项目：填写名称/约定并勾选知识库后提交创建', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithProviders(
      <ProjectDialog
        open
        project={null}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={onOpenChange}
      />,
    );

    expect(screen.getByText('新建项目')).toBeInTheDocument();
    await user.type(screen.getByLabelText('项目名称'), '论文');
    await user.type(screen.getByLabelText('项目约定'), '仅作约定');
    expect(screen.getByTestId('project-instructions-count')).toHaveTextContent('4/2000');
    await user.click(screen.getByLabelText('产品资料库'));
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiPost).mock.calls[0]).toEqual([
      '/api/projects',
      {
        name: '论文',
        emoji: null,
        color: null,
        description: '',
        instructions: '仅作约定',
        defaultAssistantId: null,
        knowledgeBaseIds: ['kb1'],
        workingDirectory: null,
        pinned: false,
      },
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('v7.42 工作目录：可手动输入或选择文件夹并提交更新', async () => {
    const user = userEvent.setup();
    const pickDirectory = vi.fn(async () => 'D:\\work\\picked');
    (window as unknown as { wbfm?: { dialog?: { pickDirectory?: typeof pickDirectory } } }).wbfm = {
      dialog: { pickDirectory },
    };
    renderWithProviders(
      <ProjectDialog
        open
        project={PROJECT}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('工作目录（可选）')).toHaveValue('');
    expect(screen.getByTestId('project-working-directory-pick')).toHaveTextContent('选择文件夹');
    await user.click(screen.getByTestId('project-working-directory-pick'));
    await waitFor(() => expect(pickDirectory).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('工作目录（可选）')).toHaveValue('D:\\work\\picked');

    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(apiPatch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiPatch).mock.calls[0]![1]).toMatchObject({
      workingDirectory: 'D:\\work\\picked',
    });
  });

  it('v7.42 编辑项目：清空工作目录提交 null（解绑）', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ProjectDialog
        open
        project={{ ...PROJECT, workingDirectory: '/work/demo' }}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('工作目录（可选）');
    expect(input).toHaveValue('/work/demo');
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(apiPatch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiPatch).mock.calls[0]![1]).toMatchObject({ workingDirectory: null });
  });

  it('编辑项目：删除需二次确认并说明会话移入未分组', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onDeleted = vi.fn();
    renderWithProviders(
      <ProjectDialog
        open
        project={PROJECT}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={onOpenChange}
        onDeleted={onDeleted}
      />,
    );

    expect(screen.getByText('编辑项目')).toBeInTheDocument();
    expect(screen.getByLabelText('项目名称')).toHaveValue('论文');
    expect(screen.getByLabelText('产品资料库')).toBeChecked();
    expect(screen.getByLabelText('合同库')).not.toBeChecked();

    await user.click(screen.getByTestId('project-delete'));
    expect(
      await screen.findByText('删除项目「论文」？会话将移入未分组，不会被删除。'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '删除' }));

    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith('/api/projects/p1'));
    expect(onDeleted).toHaveBeenCalledWith('p1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('编辑项目：可切换归档状态并提交更新', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithProviders(
      <ProjectDialog
        open
        project={PROJECT}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.click(screen.getByTestId('project-archive-toggle'));
    await waitFor(() => expect(apiPatch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiPatch).mock.calls[0]![0]).toBe('/api/projects/p1');
    expect(vi.mocked(apiPatch).mock.calls[0]![1]).toEqual({ archivedAt: expect.any(String) });
    expect(await screen.findByText('取消归档')).toBeInTheDocument();
  });

  it('编辑项目：保存时提交修改后的字段', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ProjectDialog
        open
        project={PROJECT}
        assistants={ASSISTANTS}
        knowledgeBases={KNOWLEDGE_BASES}
        onOpenChange={vi.fn()}
      />,
    );

    const nameInput = screen.getByLabelText('项目名称');
    await user.clear(nameInput);
    await user.type(nameInput, '论文二稿');
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(apiPatch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(apiPatch).mock.calls[0]![0]).toBe('/api/projects/p1');
    expect(vi.mocked(apiPatch).mock.calls[0]![1]).toMatchObject({
      name: '论文二稿',
      instructions: '先查资料再回答',
      defaultAssistantId: 'a1',
      knowledgeBaseIds: ['kb1'],
    });
  });
});
